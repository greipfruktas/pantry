import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { ComponentType } from 'react';
import { expect, it, vi } from 'vitest';

import { GenerationSettings } from './GenerationSettings';

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Platform: { ...reactNative.Platform, OS: 'ios' },
    Pressable: 'Pressable',
    Switch: 'RCTSwitch',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

it('provides a 44 point accessible switch target and toggles it', () => {
  const onAllowOptionalChange = vi.fn();
  const view = render(
    <GenerationSettings
      allowOptional={false}
      onAllowOptionalChange={onAllowOptionalChange}
      onServingsChange={vi.fn()}
      servings="1"
    />,
  );

  const target = screen.getByRole('switch', { name: 'Allow optional ingredients' });
  expect(target.props.accessibilityState).toEqual({ checked: false });
  expect(StyleSheet.flatten(target.props.style)).toEqual(expect.objectContaining({
    minHeight: 44,
    minWidth: 44,
  }));
  expect(view.UNSAFE_getByType('RCTSwitch' as unknown as ComponentType).props).toEqual(expect.objectContaining({
    focusable: false,
    tabIndex: -1,
  }));

  fireEvent.press(target);
  expect(onAllowOptionalChange).toHaveBeenCalledWith(true);
});
