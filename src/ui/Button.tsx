import { forwardRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  type PressableProps,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  type View,
} from 'react-native';

import { tokens } from '../theme/tokens';
import { AppText } from './Text';

export interface AppButtonProps extends Omit<PressableProps, 'accessibilityLabel' | 'children' | 'style'> {
  accessibilityLabel: string;
  children: ReactNode;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}

export const AppButton = forwardRef<View, AppButtonProps>(function AppButton({
  accessibilityState,
  children,
  disabled = false,
  loading = false,
  onBlur,
  onFocus,
  style,
  ...pressableProps
}: AppButtonProps, ref) {
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled || loading;

  return (
    <Pressable
      ref={ref}
      {...pressableProps}
      accessibilityRole="button"
      accessibilityState={{ ...accessibilityState, busy: loading, disabled: isDisabled }}
      disabled={isDisabled}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      style={({ pressed }) => [
        styles.base,
        pressed && !isDisabled && styles.pressed,
        focused && styles.focused,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={tokens.colors.onPrimary} /> : null}
      <AppText color="onPrimary" variant="label">
        {loading ? 'Loading…' : children}
      </AppText>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    backgroundColor: tokens.colors.primary,
    borderColor: tokens.colors.primary,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    flexDirection: 'row',
    gap: tokens.spacing.small,
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: tokens.spacing.medium,
    paddingVertical: tokens.spacing.small,
  },
  pressed: {
    backgroundColor: tokens.colors.primaryPressed,
  },
  focused: {
    borderColor: tokens.colors.focus,
    borderWidth: 3,
  },
  disabled: {
    backgroundColor: tokens.colors.disabled,
    borderColor: tokens.colors.disabled,
    opacity: 0.8,
  },
});
