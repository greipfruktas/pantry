import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { deleteAccountData, deleteStoredScans, PrivacyApiError } from './privacy-api';

const drafts = vi.hoisted(() => ({ clearAllDrafts: vi.fn() }));

vi.mock('@/src/lib/persisted-drafts', () => drafts);

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    auth: { signOut: vi.fn() },
    functions: { invoke: vi.fn() },
  },
}));

describe('privacy API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.clearAllDrafts.mockResolvedValue(undefined);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
  });

  it('deletes the current owner stored scans', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 2, deletedRecords: 1 },
      error: null,
    });

    await expect(deleteStoredScans()).resolves.toEqual({ deletedObjects: 2, deletedRecords: 1 });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('manage-account-data', {
      body: { action: 'delete-scans' },
    });
  });

  it('requires the explicit account confirmation and clears the local session after deletion', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 },
      error: null,
    });

    await deleteAccountData('DELETE', 'owner-1');

    expect(supabase.functions.invoke).toHaveBeenCalledWith('manage-account-data', {
      body: { action: 'delete-account', confirmation: 'DELETE' },
    });
    expect(drafts.clearAllDrafts).toHaveBeenCalledWith('owner-1');
    expect(drafts.clearAllDrafts.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(supabase.functions.invoke).mock.invocationCallOrder[0],
    );
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('returns a stable deletion code instead of raw function details', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { error: { code: 'DELETE_FAILED', message: 'internal storage details' } },
      error: new Error('function failed') as never,
    });

    await expect(deleteStoredScans()).rejects.toEqual(new PrivacyApiError('DELETE_FAILED'));
  });

  it('does not report completion when the deleted account session cannot be cleared locally', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { deletedObjects: 0, deletedRecords: 0 },
      error: null,
    });
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: new Error('private session detail') as never,
    });

    await expect(deleteAccountData('DELETE', 'owner-1')).rejects.toEqual(
      new PrivacyApiError('DELETE_FAILED'),
    );
  });
});
