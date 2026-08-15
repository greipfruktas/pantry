const MAX_ERROR_BYTES = 8_192;
const ERROR_TIMEOUT_MS = 1_000;

export class FunctionApiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'FunctionApiError';
  }
}

export function functionTransportCode(error: unknown): 'NETWORK_UNAVAILABLE' | 'PROVIDER_UNAVAILABLE' {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return (typeof navigator !== 'undefined' && navigator.onLine === false)
    || message.includes('network request failed')
    || message.includes('failed to fetch')
    || message.includes('failed to send a request to the edge function')
    || message.includes('networkerror')
    ? 'NETWORK_UNAVAILABLE'
    : 'PROVIDER_UNAVAILABLE';
}

async function readBounded(response: Response): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ERROR_TIMEOUT_MS);
  const reader = response.body?.getReader();
  if (!reader) {
    const declared = response.headers.get('content-length');
    if (declared && Number(declared) > MAX_ERROR_BYTES) return null;
    try {
      const text = await Promise.race([
        response.text(),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener('abort', () => reject(new Error('FUNCTION_ERROR_TIMEOUT')), { once: true });
        }),
      ]);
      if (new TextEncoder().encode(text).byteLength > MAX_ERROR_BYTES) return null;
      try { return JSON.parse(text); } catch { return null; }
    } finally {
      clearTimeout(timeout);
    }
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  controller.signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      const result = await Promise.race([
        reader.read(),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener('abort', () => reject(new Error('FUNCTION_ERROR_TIMEOUT')), { once: true });
        }),
      ]);
      if (result.done) break;
      size += result.value.byteLength;
      if (size > MAX_ERROR_BYTES) {
        cancel();
        return null;
      }
      chunks.push(result.value);
    }
  } finally {
    clearTimeout(timeout);
    controller.signal.removeEventListener('abort', cancel);
    try { reader.releaseLock(); } catch { /* already cancelled */ }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

export async function functionErrorCode(error: unknown, data: unknown): Promise<string | null> {
  const direct = (data as { error?: { code?: unknown } } | null)?.error?.code;
  if (typeof direct === 'string') return direct;
  const details = error as { context?: unknown; response?: unknown } | null;
  const response = details?.context instanceof Response
    ? details.context
    : details?.response instanceof Response ? details.response : null;
  if (!response) return null;
  try {
    const payload = await readBounded(response);
    const code = (payload as { error?: { code?: unknown } } | null)?.error?.code;
    if (typeof code === 'string') return code;
  } catch {
    // Stable status mapping below handles malformed, oversized, and stalled bodies.
  }
  if (response.status === 401 || response.status === 403) return 'AUTH_REQUIRED';
  if (response.status === 429) return 'RATE_LIMITED';
  if (response.status === 422) return 'UNSAFE_RECIPE';
  if (response.status === 409) return 'RECIPE_CONFLICT';
  if (response.status === 400) return 'INVALID_INPUT';
  return null;
}

export async function withFunctionDeadline<T>(operation: (signal: AbortSignal) => Promise<T>, ms = 30_000): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error('FUNCTION_TIMEOUT'));
    }, ms);
  });
  try { return await Promise.race([operation(controller.signal), deadline]); }
  finally { if (timeout) clearTimeout(timeout); }
}
