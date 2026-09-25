let pendingNotice: string | null = null;

export function publishAccountDeletionNotice(notice: string): void {
  pendingNotice = notice;
}

export function takeAccountDeletionNotice(): string | null {
  const notice = pendingNotice;
  pendingNotice = null;
  return notice;
}
