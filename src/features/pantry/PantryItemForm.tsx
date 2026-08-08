import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { AppText } from '@/src/ui/Text';
import type { PantryItemInput } from './pantry-repository';

export interface PantryItemFormProps {
  initialValue?: PantryItemInput;
  onCancel?: () => void;
  onSubmit: (input: PantryItemInput) => Promise<unknown> | unknown;
  saving?: boolean;
}

export function PantryItemForm({ initialValue, onCancel, onSubmit, saving = false }: PantryItemFormProps) {
  const [name, setName] = useState(initialValue?.name ?? '');
  const [quantity, setQuantity] = useState(initialValue?.quantity?.toString() ?? '');
  const [unit, setUnit] = useState(initialValue?.unit ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(initialValue?.name ?? '');
    setQuantity(initialValue?.quantity?.toString() ?? '');
    setUnit(initialValue?.unit ?? '');
    setError(null);
  }, [initialValue]);

  async function submit() {
    const trimmedName = name.trim();
    const parsedQuantity = quantity.trim() ? Number(quantity) : null;
    if (!trimmedName) {
      setError('Ingredient name is required.');
      return;
    }
    if (parsedQuantity != null && (!Number.isFinite(parsedQuantity) || parsedQuantity < 0)) {
      setError('Enter a quantity of zero or greater.');
      return;
    }
    setError(null);
    try {
      await onSubmit({ name: trimmedName, quantity: parsedQuantity, unit: unit.trim() || null });
      if (!initialValue) {
        setName('');
        setQuantity('');
        setUnit('');
      }
    } catch {
      setError('Could not save this pantry item. Try again.');
    }
  }

  return (
    <View style={styles.card}>
      <AppText variant="label">{initialValue ? 'Edit pantry item' : 'Add pantry item'}</AppText>
      <TextInput
        accessibilityLabel="Ingredient name"
        autoCapitalize="sentences"
        onChangeText={setName}
        placeholder="e.g. chickpeas"
        style={styles.input}
        value={name}
      />
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Quantity"
          keyboardType="decimal-pad"
          onChangeText={setQuantity}
          placeholder="Quantity"
          style={[styles.input, styles.flex]}
          value={quantity}
        />
        <TextInput
          accessibilityLabel="Unit"
          onChangeText={setUnit}
          placeholder="Unit"
          style={[styles.input, styles.flex]}
          value={unit}
        />
      </View>
      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
      <View style={styles.actions}>
        <AppButton
          accessibilityLabel={initialValue ? 'Save pantry item' : 'Add pantry item'}
          loading={saving}
          onPress={() => void submit()}
          style={styles.flex}
        >
          {initialValue ? 'Save' : 'Add'}
        </AppButton>
        {onCancel ? (
          <AppButton accessibilityLabel="Cancel editing" onPress={onCancel} style={styles.secondary}>
            Cancel
          </AppButton>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  input: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  row: { flexDirection: 'row', gap: tokens.spacing.small },
  actions: { flexDirection: 'row', gap: tokens.spacing.small },
  flex: { flex: 1 },
  secondary: { backgroundColor: tokens.colors.textMuted, borderColor: tokens.colors.textMuted },
});
