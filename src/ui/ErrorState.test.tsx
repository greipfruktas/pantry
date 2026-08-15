import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { describe, expect, it, vi } from 'vitest';

import { ErrorState } from './ErrorState';

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Pressable: 'Pressable',
    Text: 'Text',
    View: 'View',
  };
});

describe('ErrorState', () => {
  it('announces stable error copy and keeps retry keyboard-accessible', () => {
    const onRetry = vi.fn();
    render(<ErrorState error={Object.assign(new Error('raw secret'), { code: 'RATE_LIMITED' })} onRetry={onRetry} />);

    const alert = screen.getByRole('alert');
    expect(alert).toBeTruthy();
    expect(within(alert).queryByLabelText('Try again')).toBeNull();
    expect(screen.getByText('Too many requests')).toBeTruthy();
    expect(screen.queryByText('raw secret')).toBeNull();
    fireEvent.press(screen.getByLabelText('Try again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
