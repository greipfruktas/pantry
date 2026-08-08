import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { expect, it, vi } from 'vitest';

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

it('shows a visible focus indicator on allergy switches and custom allergy controls', () => {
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
      borderColor: '#FFFFFF',
      borderWidth: 3,
      minHeight: 44,
      minWidth: 44,
    });
  }
});
