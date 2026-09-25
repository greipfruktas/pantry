import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { deleteAccountData, deleteStoredScans, exportAccountData, PrivacyApiError } from './privacy-api';
import { takeAccountDeletionNotice } from './account-deletion-notice';

const drafts = vi.hoisted(() => ({ clearAllDrafts: vi.fn() }));

vi.mock('@/src/lib/persisted-drafts', () => drafts);

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    auth: { signOut: vi.fn() },
    functions: { invoke: vi.fn() },
    rpc: vi.fn(),
  },
}));

describe('privacy API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.clearAllDrafts.mockResolvedValue(undefined);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('deletes the current owner stored scans', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 2, deletedRecords: 1 },
      error: null,
    });

    await expect(deleteStoredScans()).resolves.toEqual({ deletedObjects: 2, deletedRecords: 1 });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('manage-account-data', expect.objectContaining({
      body: { action: 'delete-scans' },
      signal: expect.any(AbortSignal),
    }));
  });

  it('exports data through an owner-derived RPC with no client owner argument', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { pantry: [], recipes: [] }, error: null } as never);
    await expect(exportAccountData()).resolves.toEqual({ pantry: [], recipes: [] });
    expect(supabase.rpc).toHaveBeenCalledWith('export_account_data', {});
  });

  it('requires explicit confirmation, then clears local data after remote deletion succeeds', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 },
      error: null,
    });

    await expect(deleteAccountData('DELETE', 'owner-1')).resolves.toEqual({
      draftsCleared: true,
      remoteConfirmed: true,
      sessionCleared: true,
    });

    expect(supabase.functions.invoke).toHaveBeenCalledWith('manage-account-data', expect.objectContaining({
      body: { action: 'delete-account', confirmation: 'DELETE' },
      signal: expect.any(AbortSignal),
    }));
    expect(drafts.clearAllDrafts).toHaveBeenCalledWith(
      'owner-1',
      { preventFutureWrites: true },
    );
    expect(drafts.clearAllDrafts.mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(supabase.functions.invoke).mock.invocationCallOrder[0],
    );
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('publishes the result before sign-out can synchronously unmount the privacy screen', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 }, error: null,
    });
    let noticeDuringSignOut: string | null = null;
    vi.mocked(supabase.auth.signOut).mockImplementation(async () => {
      noticeDuringSignOut = takeAccountDeletionNotice();
      return { error: null };
    });

    await deleteAccountData('DELETE', 'owner-1');

    expect(noticeDuringSignOut).toBe('Account deleted.');
  });

  it('reads a stable deletion code from the bounded function error response', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), {
        context: new Response(JSON.stringify({
          error: { code: 'AUTH_REQUIRED', message: 'internal authentication details' },
        }), { status: 401 }),
      }) as never,
    });

    await expect(deleteStoredScans()).rejects.toEqual(new PrivacyApiError('AUTH_REQUIRED'));
  });

  it('maps an empty gateway forbidden response to authentication recovery', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), {
        context: new Response(null, { status: 403 }),
      }) as never,
    });

    await expect(deleteStoredScans()).rejects.toEqual(new PrivacyApiError('AUTH_REQUIRED'));
  });

  it('retains local drafts when remote account deletion fails', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), {
        context: new Response(JSON.stringify({ error: { code: 'DELETE_FAILED' } }), { status: 503 }),
      }) as never,
    });

    await expect(deleteAccountData('DELETE', 'owner-1')).rejects.toEqual(
      new PrivacyApiError('DELETE_FAILED'),
    );
    expect(drafts.clearAllDrafts).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it('does not downgrade confirmed server deletion when local cleanup fails', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 },
      error: null,
    });
    drafts.clearAllDrafts.mockRejectedValue(new Error('local storage unavailable'));
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: new Error('private session detail') as never,
    });

    await expect(deleteAccountData('DELETE', 'owner-1')).resolves.toEqual({
      draftsCleared: false,
      remoteConfirmed: true,
      sessionCleared: false,
    });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('settles with an observable warning result when local draft cleanup stalls', async () => {
    vi.useFakeTimers();
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 },
      error: null,
    });
    drafts.clearAllDrafts.mockReturnValueOnce(new Promise(() => undefined));

    const deletion = deleteAccountData('DELETE', 'owner-1');
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(deletion).resolves.toEqual({ draftsCleared: false, remoteConfirmed: true, sessionCleared: true });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('settles with an observable warning result when local sign-out stalls', async () => {
    vi.useFakeTimers();
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 },
      error: null,
    });
    vi.mocked(supabase.auth.signOut).mockReturnValueOnce(new Promise(() => undefined));

    const deletion = deleteAccountData('DELETE', 'owner-1');
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(deletion).resolves.toEqual({ draftsCleared: true, remoteConfirmed: true, sessionCleared: false });
  });

  it('does not read an oversized declared function error response', async () => {
    let cancelled = false;
    const response = new Response(new ReadableStream({
      cancel() { cancelled = true; },
    }), {
      headers: { 'content-length': '8193' },
      status: 503,
    });
    const bodyRead = vi.spyOn(response, 'text');
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), { response }) as never,
    });

    await expect(deleteStoredScans()).rejects.toEqual(new PrivacyApiError('DELETE_FAILED'));
    expect(bodyRead).not.toHaveBeenCalled();
    expect(cancelled).toBe(true);
  });

  it('aborts a stalled function invocation at the privacy request deadline', async () => {
    vi.useFakeTimers();
    let invocationSignal: AbortSignal | undefined;
    vi.mocked(supabase.functions.invoke).mockImplementation((_name, options) => {
      invocationSignal = options?.signal;
      return new Promise(() => undefined);
    });

    const deletion = deleteStoredScans();
    const rejected = expect(deletion).rejects.toEqual(new PrivacyApiError('DELETE_FAILED'));
    await vi.advanceTimersByTimeAsync(30_000);

    await rejected;
    expect(invocationSignal?.aborted).toBe(true);
  });

  it('retires local data after an ambiguous account-deletion timeout', async () => {
    vi.useFakeTimers();
    vi.mocked(supabase.functions.invoke).mockReturnValueOnce(new Promise(() => undefined));

    const deletion = deleteAccountData('DELETE', 'owner-1');
    await vi.advanceTimersByTimeAsync(30_000);

    await expect(deletion).resolves.toEqual({
      draftsCleared: true,
      remoteConfirmed: false,
      sessionCleared: true,
    });
    expect(drafts.clearAllDrafts).toHaveBeenCalledWith('owner-1', { preventFutureWrites: true });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('retires local data when Functions resolves a fetch error after account deletion may have completed', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('Failed to send a request to the Edge Function'), {
        name: 'FunctionsFetchError',
      }) as never,
    });

    await expect(deleteAccountData('DELETE', 'owner-1')).resolves.toEqual({
      draftsCleared: true,
      remoteConfirmed: false,
      sessionCleared: true,
    });
    expect(drafts.clearAllDrafts).toHaveBeenCalledWith('owner-1', { preventFutureWrites: true });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('cancels a stalled function error stream at the parsing deadline', async () => {
    vi.useFakeTimers();
    let cancelled = false;
    const context = new Response(new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }), { status: 503 });
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), { context }) as never,
    });

    const deletion = deleteStoredScans();
    const rejected = expect(deletion).rejects.toEqual(new PrivacyApiError('DELETE_FAILED'));
    await vi.advanceTimersByTimeAsync(1_000);

    await rejected;
    expect(cancelled).toBe(true);
  });

  it('does not await hostile cancellation after a streamed error exceeds the byte limit', async () => {
    let cancellationStarted = false;
    const context = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(8_193));
      },
      cancel() {
        cancellationStarted = true;
        return new Promise(() => undefined);
      },
    }), { status: 503 });
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), { context }) as never,
    });

    await expect(deleteStoredScans()).rejects.toEqual(new PrivacyApiError('DELETE_FAILED'));
    expect(cancellationStarted).toBe(true);
  });

  it('uses an export-specific stable error without deletion copy', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: null, error: new Error('offline') } as never);
    await expect(exportAccountData()).rejects.toEqual(new PrivacyApiError('EXPORT_FAILED'));
  });
});
