import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { PhotoRecognitionApiError, uploadAndRecognizePhoto } from './photo-api';

const client = vi.hoisted(() => ({
  getUser: vi.fn(),
  invoke: vi.fn(),
  remove: vi.fn(),
  upload: vi.fn(),
}));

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
    expect(supabase.functions.invoke).toHaveBeenCalledWith('recognize-ingredients', {
      body: { storagePath: path },
    });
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
});
