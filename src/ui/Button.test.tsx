import { fireEvent, render } from '@testing-library/react-native';
import { Pressable, StyleSheet } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { AppButton } from './Button';
import { AppText } from './Text';

describe('AppButton', () => {
  it('provides a button role and a 44-point minimum target', () => {
    const { UNSAFE_getByType } = render(
      <AppButton accessibilityLabel="Cook now" onPress={vi.fn()}>Cook now</AppButton>,
    );

    const button = UNSAFE_getByType(Pressable);
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('Cook now');
    expect(StyleSheet.flatten(button.props.style({ pressed: false }))).toMatchObject({
      minHeight: 44,
      minWidth: 44,
    });
  });

  it('communicates loading and disables interaction', () => {
    const { UNSAFE_getByType } = render(
      <AppButton accessibilityLabel="Cook now" loading onPress={vi.fn()}>
        Cook now
      </AppButton>,
    );

    const button = UNSAFE_getByType(Pressable);

    expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    expect(button.props.disabled).toBe(true);
    expect(button.findByType(AppText).props.children).toBe('Loading…');
  });

  it('shows a high-contrast white focus border', () => {
    const { UNSAFE_getByType } = render(
      <AppButton accessibilityLabel="Cook now" onPress={vi.fn()}>Cook now</AppButton>,
    );

    fireEvent(UNSAFE_getByType(Pressable), 'focus');

    const button = UNSAFE_getByType(Pressable);
    expect(StyleSheet.flatten(button.props.style({ pressed: false }))).toMatchObject({
      borderColor: '#FFFFFF',
      borderWidth: 3,
    });
  });
});
