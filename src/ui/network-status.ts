export function initialNetworkIsOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function subscribeToNetworkStatus(listener: (offline: boolean) => void): () => void {
  const eventTarget = globalThis as typeof globalThis & {
    addEventListener?: (name: string, callback: () => void) => void;
    removeEventListener?: (name: string, callback: () => void) => void;
  };
  if (!eventTarget.addEventListener || !eventTarget.removeEventListener) return () => undefined;
  const refresh = () => listener(initialNetworkIsOffline());
  eventTarget.addEventListener('online', refresh);
  eventTarget.addEventListener('offline', refresh);
  return () => {
    eventTarget.removeEventListener?.('online', refresh);
    eventTarget.removeEventListener?.('offline', refresh);
  };
}
