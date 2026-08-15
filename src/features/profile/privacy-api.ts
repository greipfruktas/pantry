import { z } from 'zod';

import { clearAllDrafts } from '@/src/lib/persisted-drafts';
import { supabase } from '@/src/lib/supabase';
import { publishAccountDeletionNotice } from './account-deletion-notice';

const DeleteResultSchema = z.object({
  deletedObjects: z.number().int().nonnegative(),
  deletedRecords: z.number().int().nonnegative(),
}).strict();

const PrivacyErrorCodeSchema = z.enum(['AUTH_REQUIRED', 'DELETE_FAILED', 'EXPORT_FAILED', 'INVALID_INPUT']);
const MAX_ERROR_PAYLOAD_BYTES = 8_192;
const ERROR_BODY_TIMEOUT_MS = 1_000;
const LOCAL_CLEANUP_TIMEOUT_MS = 2_000;
const PRIVACY_REQUEST_TIMEOUT_MS = 30_000;
export type PrivacyErrorCode = z.infer<typeof PrivacyErrorCodeSchema>;

export class PrivacyApiError extends Error {
  constructor(readonly code: PrivacyErrorCode) {
    super(code);
    this.name = 'PrivacyApiError';
  }
}

export interface AccountDeletionResult {
  draftsCleared: boolean;
  remoteConfirmed: boolean;
  sessionCleared: boolean;
}

class AmbiguousDeletionError extends Error {}

function isAmbiguousDeletionTransport(error: unknown): boolean {
  const value = error as { name?: unknown; message?: unknown } | null;
  const name = typeof value?.name === 'string' ? value.name.toLowerCase() : '';
  const message = typeof value?.message === 'string' ? value.message.toLowerCase() : '';
  return name === 'functionsfetcherror'
    || message.includes('failed to send a request to the edge function')
    || message.includes('failed to fetch')
    || message.includes('network request failed');
}

function parsedErrorCode(data: unknown): PrivacyErrorCode | null {
  const parsed = PrivacyErrorCodeSchema.safeParse(
    (data as { error?: { code?: unknown } } | null)?.error?.code,
  );
  return parsed.success ? parsed.data : null;
}

function declaredContentLength(response: Response): number | null {
  const value = response.headers.get('content-length');
  if (!value || !/^(?:0|[1-9][0-9]*)$/u.test(value)) return null;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : null;
}

function exceedsUtf8ByteLimit(value: string, limit: number): boolean {
  let length = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x7f) length += 1;
    else if (codePoint <= 0x7ff) length += 2;
    else if (codePoint <= 0xffff) length += 3;
    else length += 4;
    if (length > limit) return true;
  }
  return false;
}

async function withDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<T>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error('PRIVACY_OPERATION_TIMEOUT'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation(controller.signal), deadline]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

async function boundedResponseJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const contentLength = declaredContentLength(response);
  if (contentLength !== null && contentLength > MAX_ERROR_PAYLOAD_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) {
    const text = await response.text();
    if (signal.aborted) throw new Error('PRIVACY_OPERATION_TIMEOUT');
    if (exceedsUtf8ByteLimit(text, MAX_ERROR_PAYLOAD_BYTES)) return null;
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  const chunks: Uint8Array[] = [];
  let bytesRead = 0;
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('PRIVACY_OPERATION_TIMEOUT');
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > MAX_ERROR_PAYLOAD_BYTES) {
        cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    try {
      reader.releaseLock();
    } catch {
      // Cancellation is already in progress; the deadline still settles independently.
    }
  }
  const bytes = new Uint8Array(bytesRead);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function errorCode(error: unknown, data: unknown): Promise<PrivacyErrorCode> {
  const direct = parsedErrorCode(data);
  if (direct) return direct;
  const details = error as { context?: unknown; response?: unknown } | null;
  const response = details?.context instanceof Response
    ? details.context
    : details?.response instanceof Response ? details.response : null;
  if (!response) return 'DELETE_FAILED';
  try {
    const payload = await withDeadline(
      (signal) => boundedResponseJson(response, signal),
      ERROR_BODY_TIMEOUT_MS,
    );
    const parsed = parsedErrorCode(payload);
    if (parsed) return parsed;
  } catch {
    // A malformed server response is intentionally collapsed to stable copy below.
  }
  if (response.status === 401 || response.status === 403) return 'AUTH_REQUIRED';
  if (response.status === 400) return 'INVALID_INPUT';
  return 'DELETE_FAILED';
}

async function invoke(action: { action: 'delete-scans' } | {
  action: 'delete-account';
  confirmation: 'DELETE';
}) {
  let result: Awaited<ReturnType<typeof supabase.functions.invoke>>;
  try {
    result = await withDeadline(
      (signal) => supabase.functions.invoke('manage-account-data', { body: action, signal }),
      PRIVACY_REQUEST_TIMEOUT_MS,
    );
  } catch {
    if (action.action === 'delete-account') throw new AmbiguousDeletionError();
    throw new PrivacyApiError('DELETE_FAILED');
  }
  const { data, error } = result;
  if (error) {
    if (action.action === 'delete-account' && isAmbiguousDeletionTransport(error)) {
      throw new AmbiguousDeletionError();
    }
    throw new PrivacyApiError(await errorCode(error, data));
  }
  const parsed = DeleteResultSchema.safeParse(data);
  if (!parsed.success) throw new PrivacyApiError('DELETE_FAILED');
  return parsed.data;
}

export async function deleteStoredScans() {
  return await invoke({ action: 'delete-scans' });
}

export async function exportAccountData(): Promise<unknown> {
  const { data, error } = await supabase.rpc('export_account_data', {});
  if (error || !data) throw new PrivacyApiError('EXPORT_FAILED');
  return data;
}

export async function deleteAccountData(
  confirmation: 'DELETE',
  ownerId: string,
): Promise<AccountDeletionResult> {
  let remoteConfirmed = true;
  try {
    await invoke({ action: 'delete-account', confirmation });
  } catch (error) {
    if (!(error instanceof AmbiguousDeletionError)) throw error;
    // The request may have deleted Auth after the client lost the response. Retire this
    // owner's local data and session so a confirmed remote deletion cannot strand it.
    remoteConfirmed = false;
  }
  const draftsCleared = await withDeadline(
    () => clearAllDrafts(ownerId, { preventFutureWrites: true }),
    LOCAL_CLEANUP_TIMEOUT_MS,
  ).then(() => true, () => false);
  publishAccountDeletionNotice(!remoteConfirmed
    ? 'Deletion was requested, but the server response was lost. Sign in again to verify the account is gone; if it remains, retry deletion.'
    : draftsCleared
      ? 'Account deleted.'
      : 'Account deleted. Clear this app’s local storage before another person uses this device.');
  const sessionCleared = await withDeadline(
    () => supabase.auth.signOut({ scope: 'local' }),
    LOCAL_CLEANUP_TIMEOUT_MS,
  )
    .then(({ error }) => !error, () => false);
  return { draftsCleared, remoteConfirmed, sessionCleared };
}
