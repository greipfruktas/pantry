export class BodyTooLargeError extends Error {
  constructor() {
    super('Body exceeds configured limit');
    this.name = 'BodyTooLargeError';
  }
}

export class BodyReadAbortedError extends Error {
  constructor() {
    super('Body read aborted');
    this.name = 'BodyReadAbortedError';
  }
}

export function withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new BodyReadAbortedError());

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new BodyReadAbortedError());
    signal.addEventListener('abort', abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function declaredByteLength(value: string | null): number | null {
  if (value === null || !/^\d+$/u.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  contentLength: string | null,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  const declaredLength = declaredByteLength(contentLength);
  if (declaredLength !== null && declaredLength > maxBytes) {
    void body?.cancel().catch(() => undefined);
    throw new BodyTooLargeError();
  }
  if (!body) return '';

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const read = reader.read();
      const result = signal ? await withAbort(read, signal) : await read;
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError();
      }
      chunks.push(result.value);
    }
  } catch (error) {
    if (error instanceof BodyReadAbortedError) {
      void reader.cancel().catch(() => undefined);
    }
    throw error;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Cancellation may still be settling; it must not delay the body limit or deadline.
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
