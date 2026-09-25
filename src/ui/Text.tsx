import type { ComponentProps } from 'react';
import { StyleSheet, Text } from 'react-native';

import { tokens } from '../theme/tokens';

export interface AppTextProps extends ComponentProps<typeof Text> {
  color?: 'default' | 'muted' | 'onPrimary';
  variant?: 'body' | 'label' | 'title';
}

export function AppText({ color = 'default', style, variant = 'body', ...props }: AppTextProps) {
  return <Text {...props} style={[styles.base, styles[variant], colorStyles[color], style]} />;
}

const styles = StyleSheet.create({
  base: {
    color: tokens.colors.text,
  },
  body: {
    fontSize: tokens.typography.body,
    lineHeight: 24,
  },
  label: {
    fontSize: tokens.typography.label,
    fontWeight: '700',
    lineHeight: 22,
  },
  title: {
    fontSize: tokens.typography.title,
    fontWeight: '700',
    lineHeight: 38,
  },
});

const colorStyles = StyleSheet.create({
  default: { color: tokens.colors.text },
  muted: { color: tokens.colors.textMuted },
  onPrimary: { color: tokens.colors.onPrimary },
});
