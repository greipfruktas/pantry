import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { expect, it, vi } from 'vitest';

import { tokens } from '@/src/theme/tokens';
import { RestrictionForm } from './RestrictionForm';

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

function channel(value: string) {
  const component = Number.parseInt(value, 16) / 255;
  return component <= 0.04045
    ? component / 12.92
    : ((component + 0.055) / 1.055) ** 2.4;
}

function contrastRatio(first: string, second: string) {
  const luminance = (color: string) => (
    0.2126 * channel(color.slice(1, 3))
    + 0.7152 * channel(color.slice(3, 5))
    + 0.0722 * channel(color.slice(5, 7))
  );
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

it('uses a contrast-safe focus indicator on light profile controls', () => {
  const focusOnLight = (tokens.colors as typeof tokens.colors & { focusOnLight?: string }).focusOnLight ?? '';
  expect(focusOnLight).toBe('#8A3B12');
  expect(contrastRatio(focusOnLight, tokens.colors.surface)).toBeGreaterThanOrEqual(3);

  render(
    <RestrictionForm
      initialValue={{ allergens: ['sesame'], dietaryPreferences: [] }}
      onSave={vi.fn().mockResolvedValue(undefined)}
      saving={false}
    />,
  );

  for (const label of ['Peanut allergy', 'Add custom allergy', 'Remove sesame allergy']) {
    const control = screen.getByLabelText(label);
    fireEvent(control, 'focus');
    expect(StyleSheet.flatten(control.props.style)).toMatchObject({
      borderColor: focusOnLight,
      borderWidth: 3,
      minHeight: 44,
      minWidth: 44,
    });
  }
});
