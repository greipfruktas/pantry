import NetInfo from '@react-native-community/netinfo';

export function initialNetworkIsOffline(): boolean {
  return false;
}

export function subscribeToNetworkStatus(listener: (offline: boolean) => void): () => void {
  return NetInfo.addEventListener((state) => {
    listener(state.isConnected === false || state.isInternetReachable === false);
  });
}
