import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { PhotoRecognitionApiError, uploadAndRecognizePhoto } from './photo-api';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

const client = vi.hoisted(() => ({
  getUser: vi.fn(),
  invoke: vi.fn(),
  remove: vi.fn(),
  upload: vi.fn(),
}));

let cleanupWarning: ReturnType<typeof vi.spyOn>;

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    auth: { getUser: client.getUser },
    functions: { invoke: client.invoke },
    storage: { from: () => ({ remove: client.remove, upload: client.upload }) },
  },
}));

describe('uploadAndRecognizePhoto', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    cleanupWarning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    client.getUser.mockResolvedValue({
      data: { user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } },
      error: null,
    });
    client.upload.mockResolvedValue({ data: { path: 'stored' }, error: null });
    client.remove.mockResolvedValue({ data: [], error: null });
    client.invoke.mockResolvedValue({
      data: {
        candidates: [{ confidence: 0.82, name: 'tomato' }],
        scanId: '11111111-1111-4111-8111-111111111111',
      },
      error: null,
    });
  });

  afterEach(() => {
    cleanupWarning.mockRestore();
  });

  it('uploads compressed bytes to the signed-in owner folder before requesting recognition', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bytes, {
      headers: { 'content-type': 'image/jpeg' },
      status: 200,
    })));

    const result = await uploadAndRecognizePhoto({
      mimeType: 'image/jpeg',
      uri: 'file://resized.jpg',
    });

    const [path, uploaded, options] = client.upload.mock.calls[0];
    expect(path).toMatch(/^aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\/[a-zA-Z0-9-]+\.jpg$/u);
    expect(new Uint8Array(uploaded)).toEqual(new Uint8Array(bytes));
    expect(options).toEqual({ contentType: 'image/jpeg', upsert: false });
    expect(supabase.functions.invoke).toHaveBeenCalledWith(
      'recognize-ingredients',
      expect.objectContaining({ body: { storagePath: path }, signal: expect.any(AbortSignal) }),
    );
    expect(result).toEqual({
      candidates: [{ confidence: 0.82, name: 'tomato' }],
      scanId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('rejects an oversized client image before storage or recognition', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array(4_194_305),
      { status: 200 },
    )));

    await expect(uploadAndRecognizePhoto({
      mimeType: 'image/jpeg',
      uri: 'file://too-large.jpg',
    })).rejects.toMatchObject({ code: 'INVALID_IMAGE' } satisfies Partial<PhotoRecognitionApiError>);
    expect(client.upload).not.toHaveBeenCalled();
    expect(client.invoke).not.toHaveBeenCalled();
  });

  it('removes the uploaded object when recognition fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    client.invoke.mockResolvedValueOnce({
      data: { error: { code: 'PROVIDER_UNAVAILABLE' } },
      error: new Error('function failed'),
    });

    await expect(uploadAndRecognizePhoto({
      mimeType: 'image/jpeg',
      uri: 'file://resized.jpg',
    })).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    const [path] = client.upload.mock.calls[0];
    expect(client.remove).toHaveBeenCalledWith([path]);
  });

  it('reports a failed orphan cleanup without exposing its owner path', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    client.invoke.mockResolvedValueOnce({
      data: { error: { code: 'PROVIDER_UNAVAILABLE' } },
      error: new Error('function failed'),
    });
    client.remove.mockResolvedValueOnce({ data: [], error: new Error('private path failure') });

    await expect(uploadAndRecognizePhoto({
      mimeType: 'image/jpeg',
      uri: 'file://resized.jpg',
    })).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    expect(cleanupWarning).toHaveBeenCalledWith('PHOTO_STORAGE_CLEANUP_FAILED');
    expect(cleanupWarning.mock.calls.flat().join(' ')).not.toContain('aaaaaaaa-aaaa');
  });

  it('bounds stalled authentication before reading or uploading the file', async () => {
    vi.useFakeTimers();
    const fileFetch = vi.fn();
    vi.stubGlobal('fetch', fileFetch);
    client.getUser.mockReturnValueOnce(new Promise(() => undefined));

    const recognition = uploadAndRecognizePhoto(
      { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
      { timeoutMs: 5 },
    );
    const rejected = expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    await vi.advanceTimersByTimeAsync(5);
    await rejected;
    expect(fileFetch).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
  });

  it('bounds a stalled local file read before uploading', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      arrayBuffer: () => new Promise(() => undefined),
      ok: true,
    }));

    const recognition = uploadAndRecognizePhoto(
      { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
      { timeoutMs: 5 },
    );
    const rejected = expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    await vi.advanceTimersByTimeAsync(5);
    await rejected;
    expect(client.upload).not.toHaveBeenCalled();
  });

  it('cleans a late successful upload after the upload stage times out', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    const upload = deferred<{ data: { path: string }; error: null }>();
    client.upload.mockReturnValueOnce(upload.promise);

    const recognition = uploadAndRecognizePhoto(
      { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
      { timeoutMs: 5 },
    );
    const rejected = expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await vi.advanceTimersByTimeAsync(5);
    await rejected;

    const [path] = client.upload.mock.calls[0];
    expect(client.remove).toHaveBeenCalledTimes(1);
    upload.resolve({ data: { path }, error: null });
    await vi.runAllTimersAsync();

    expect(client.remove).toHaveBeenCalledWith([path]);
    expect(client.remove).toHaveBeenCalledTimes(2);
    expect(client.invoke).not.toHaveBeenCalled();
  });

  it('attempts cleanup when Storage resolves an upload error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    client.upload.mockResolvedValueOnce({ data: null, error: new Error('upload failed') });

    await expect(uploadAndRecognizePhoto({
      mimeType: 'image/jpeg',
      uri: 'file://resized.jpg',
    })).rejects.toMatchObject({ code: 'UPLOAD_FAILED' });

    const [path] = client.upload.mock.calls[0];
    expect(client.remove).toHaveBeenCalledWith([path]);
    expect(client.invoke).not.toHaveBeenCalled();
  });

  it('aborts a stalled invocation and bounds cleanup after upload', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    let invocationSignal: AbortSignal | undefined;
    client.invoke.mockImplementationOnce((_name, options) => {
      invocationSignal = options.signal;
      return new Promise(() => undefined);
    });
    client.remove.mockReturnValueOnce(new Promise(() => undefined));

    const recognition = uploadAndRecognizePhoto(
      { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
      { timeoutMs: 5 },
    );
    const rejected = expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    expect(invocationSignal?.aborted).toBe(true);
    expect(client.remove).toHaveBeenCalledTimes(1);
  });

  it('cancels a stalled streaming Functions error body and removes the uploaded object', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    let bodyCancelled = false;
    const context = new Response(new ReadableStream({
      cancel() {
        bodyCancelled = true;
      },
    }), { status: 503 });
    client.invoke.mockResolvedValueOnce({
      data: null,
      error: { context },
    });

    const recognition = uploadAndRecognizePhoto(
      { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
      { timeoutMs: 25 },
    );
    await expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(bodyCancelled).toBe(true);
    const [path] = client.upload.mock.calls[0];
    expect(client.remove).toHaveBeenCalledWith([path]);
  });

  it('rejects an oversized declared no-stream error body before reading or parsing it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    const oversizedBody = JSON.stringify({ padding: 'x'.repeat(65_536) });
    const oversizedBytes = new TextEncoder().encode(oversizedBody).byteLength;
    const context = new Response(null, {
      headers: { 'content-length': String(oversizedBytes) },
      status: 503,
    });
    const readBody = vi.spyOn(context, 'text').mockResolvedValue(oversizedBody);
    const parseJson = vi.spyOn(JSON, 'parse');
    vi.spyOn(context, 'json').mockImplementation(async () => JSON.parse(await context.text()));
    client.invoke.mockResolvedValueOnce({ data: null, error: { context } });

    try {
      await expect(uploadAndRecognizePhoto(
        { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
        { timeoutMs: 25 },
      )).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

      expect(oversizedBytes).toBeGreaterThan(65_536);
      expect(readBody).not.toHaveBeenCalled();
      expect(parseJson).not.toHaveBeenCalled();
      const [path] = client.upload.mock.calls[0];
      expect(client.remove).toHaveBeenCalledWith([path]);
    } finally {
      parseJson.mockRestore();
    }
  });

  it('settles and cleans up a stalled no-stream body without parsing its late oversized result', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    const lateBody = deferred<string>();
    const oversizedBody = JSON.stringify({ padding: 'x'.repeat(65_536) });
    const context = new Response(null, { status: 503 });
    vi.spyOn(context, 'text').mockReturnValue(lateBody.promise);
    const parseJson = vi.spyOn(JSON, 'parse');
    vi.spyOn(context, 'json').mockImplementation(async () => JSON.parse(await context.text()));
    client.invoke.mockResolvedValueOnce({ data: null, error: { context } });

    try {
      const recognition = uploadAndRecognizePhoto(
        { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
        { timeoutMs: 25 },
      );

      await expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
      const [path] = client.upload.mock.calls[0];
      expect(client.remove).toHaveBeenCalledWith([path]);
      expect(parseJson).not.toHaveBeenCalled();

      lateBody.resolve(oversizedBody);
      await flushMicrotasks();

      expect(parseJson).not.toHaveBeenCalled();
      expect(client.remove).toHaveBeenCalledTimes(1);
    } finally {
      parseJson.mockRestore();
    }
  });

  it('aborts an in-flight attempt and removes its uploaded object', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      { status: 200 },
    )));
    const invocation = deferred<never>();
    client.invoke.mockReturnValueOnce(invocation.promise);
    const controller = new AbortController();

    const recognition = uploadAndRecognizePhoto(
      { mimeType: 'image/jpeg', uri: 'file://resized.jpg' },
      { signal: controller.signal, timeoutMs: 100 },
    );
    await vi.waitFor(() => expect(client.invoke).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(recognition).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const [path] = client.upload.mock.calls[0];
    expect(client.remove).toHaveBeenCalledWith([path]);
  });
});
