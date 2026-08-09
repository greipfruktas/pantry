export const PHOTO_STAGE_TIMEOUT_MS = 15_000;

export class PhotoAttemptStoppedError extends Error {
  constructor() {
    super('PHOTO_ATTEMPT_STOPPED');
    this.name = 'PhotoAttemptStoppedError';
  }
}

export function photoStageTimeout(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : PHOTO_STAGE_TIMEOUT_MS;
}

/**
 * Bounds a single stage while sharing the lifetime of the user-visible attempt.
 * APIs which do not support AbortSignal are still ignored once this promise stops.
 */
export async function runPhotoAttemptStage<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  attemptSignal: AbortSignal,
  timeoutMs: number,
): Promise<T> {
  if (attemptSignal.aborted) throw new PhotoAttemptStoppedError();
  const controller = new AbortController();
  const stop = () => controller.abort();
  attemptSignal.addEventListener('abort', stop, { once: true });
  const deadline = setTimeout(stop, timeoutMs);
  try {
    return await new Promise<T>((resolve, reject) => {
      const stopped = () => reject(new PhotoAttemptStoppedError());
      controller.signal.addEventListener('abort', stopped, { once: true });
      Promise.resolve()
        .then(() => operation(controller.signal))
        .then(resolve, reject)
        .finally(() => controller.signal.removeEventListener('abort', stopped));
    });
  } finally {
    clearTimeout(deadline);
    attemptSignal.removeEventListener('abort', stop);
  }
}
