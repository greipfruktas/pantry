import { beforeEach, describe, expect, it, vi } from 'vitest';

const network = vi.hoisted(() => ({
  listener: null as null | ((state: { isConnected: boolean; isInternetReachable: boolean }) => void),
  unsubscribe: vi.fn(),
}));

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn((listener) => {
      network.listener = listener;
      return network.unsubscribe;
    }),
  },
}));

import { subscribeToNetworkStatus } from './network-status.native';

describe('native network status', () => {
  beforeEach(() => {
    network.listener = null;
    network.unsubscribe.mockClear();
  });

  it('reports native connectivity changes and returns the native unsubscribe function', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToNetworkStatus(listener);

    network.listener?.({ isConnected: false, isInternetReachable: false });

    expect(listener).toHaveBeenCalledWith(true);
    expect(unsubscribe).toBe(network.unsubscribe);
  });
});
