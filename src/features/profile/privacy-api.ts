import { z } from 'zod';

import { clearAllDrafts } from '@/src/lib/persisted-drafts';
import { supabase } from '@/src/lib/supabase';

const DeleteResultSchema = z.object({
  deletedObjects: z.number().int().nonnegative(),
  deletedRecords: z.number().int().nonnegative(),
}).strict();

const PrivacyErrorCodeSchema = z.enum(['AUTH_REQUIRED', 'DELETE_FAILED', 'INVALID_INPUT']);
export type PrivacyErrorCode = z.infer<typeof PrivacyErrorCodeSchema>;

export class PrivacyApiError extends Error {
  constructor(readonly code: PrivacyErrorCode) {
    super(code);
    this.name = 'PrivacyApiError';
  }
}

function errorCode(data: unknown): PrivacyErrorCode {
  const parsed = PrivacyErrorCodeSchema.safeParse(
    (data as { error?: { code?: unknown } } | null)?.error?.code,
  );
  return parsed.success ? parsed.data : 'DELETE_FAILED';
}

async function invoke(action: { action: 'delete-scans' } | {
  action: 'delete-account';
  confirmation: 'DELETE';
}) {
  const { data, error } = await supabase.functions.invoke('manage-account-data', { body: action });
  if (error) throw new PrivacyApiError(errorCode(data));
  const parsed = DeleteResultSchema.safeParse(data);
  if (!parsed.success) throw new PrivacyApiError('DELETE_FAILED');
  return parsed.data;
}

export async function deleteStoredScans() {
  return await invoke({ action: 'delete-scans' });
}

export async function deleteAccountData(confirmation: 'DELETE', ownerId: string): Promise<void> {
  await clearAllDrafts(ownerId);
  await invoke({ action: 'delete-account', confirmation });
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw new PrivacyApiError('DELETE_FAILED');
}
