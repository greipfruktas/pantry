import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, userEvent } from '@testing-library/react-native';
import { expect, it, vi } from 'vitest';

import { ProfileScreen } from './ProfileScreen';

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('./profile-repository', () => ({
  profileRepository: {
    getRestrictions: vi.fn().mockResolvedValue({ allergens: [], dietaryPreferences: [] }),
    saveRestrictions: vi.fn(),
  },
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Pressable: 'Pressable',
    Switch: 'RCTSwitch',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

it('does not offer a per-request override for an allergy', async () => {
  const user = userEvent.setup();

  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProfileScreen />
    </QueryClientProvider>,
  );

  await user.press(screen.getByLabelText('Peanut allergy'));

  expect(screen.queryByText('Allow for next recipe')).toBeNull();
});
