import { render, screen } from '@testing-library/react-native';
import { describe, expect, it, vi } from 'vitest';

import { OfflineBanner } from './OfflineBanner';

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Text: 'Text',
    View: 'View',
  };
});

describe('OfflineBanner', () => {
  it('announces that drafts remain available while offline', () => {
    render(<OfflineBanner offline />);

    const banner = screen.getByRole('alert');
    expect(banner.props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByText('You’re offline. Your unsent changes stay on this device.')).toBeTruthy();
  });

  it('stays out of the accessibility tree while online', () => {
    render(<OfflineBanner offline={false} />);

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
