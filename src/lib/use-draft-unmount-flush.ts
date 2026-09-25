import { useLayoutEffect, type MutableRefObject } from 'react';

import { saveDraft } from './persisted-drafts';

export function useDraftUnmountFlush<T>(
  name: string | undefined,
  ownerId: string | undefined,
  revision: MutableRefObject<number>,
  latestDraft: MutableRefObject<T>,
): void {
  useLayoutEffect(() => () => {
    if (!name || !ownerId || revision.current === 0) return;
    void saveDraft(name, latestDraft.current, ownerId).catch(() => undefined);
  }, [latestDraft, name, ownerId, revision]);
}
