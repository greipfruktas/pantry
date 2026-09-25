import { render, screen } from '@testing-library/react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Screen } from './Screen';
import { AppText } from './Text';

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
  };
});

describe('Screen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('places a connectivity announcement before form content when offline', () => {
    vi.stubGlobal('navigator', { onLine: false });

    render(<Screen><AppText>Form content</AppText></Screen>);

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Form content')).toBeTruthy();
  });
});
