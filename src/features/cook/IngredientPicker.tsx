import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { normalizeIngredientName } from '@/src/domain/ingredients';
import type { PantryItem } from '@/src/features/pantry/pantry-repository';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { AppText } from '@/src/ui/Text';

export interface IngredientPickerProps {
  ingredients: IngredientInput[];
  onChange: (ingredients: IngredientInput[]) => void;
  pantryItems: PantryItem[];
}

function pantryIngredient(item: PantryItem): IngredientInput {
  return {
    name: item.name,
    ...(item.quantity != null ? { amount: item.quantity } : {}),
    ...(item.unit ? { unit: item.unit } : {}),
  };
}

export function IngredientPicker({ ingredients, onChange, pantryItems }: IngredientPickerProps) {
  const [input, setInput] = useState('');
  const [displayNames, setDisplayNames] = useState<Record<string, string>>({});
  const trimmedInput = input.trim();
  const selectedNames = new Set(ingredients.map((ingredient) => normalizeIngredientName(ingredient.name)));
  const availablePantry = pantryItems.filter((item) => !selectedNames.has(
    item.normalized_name || normalizeIngredientName(item.name),
  ));

  useEffect(() => {
    setDisplayNames((current) => {
      const retained = Object.entries(current).filter(([key]) => selectedNames.has(key));
      if (retained.length === Object.keys(current).length) return current;
      return Object.fromEntries(retained);
    });
  }, [ingredients]);

  function add(ingredient: IngredientInput, displayName = ingredient.name) {
    const key = normalizeIngredientName(ingredient.name);
    if (selectedNames.has(key)) return;
    onChange([...ingredients, ingredient]);
    setDisplayNames((current) => ({ ...current, [key]: displayName }));
    setInput('');
  }

  function remove(ingredient: IngredientInput) {
    const key = normalizeIngredientName(ingredient.name);
    setDisplayNames((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    onChange(ingredients.filter((candidate) => candidate !== ingredient));
  }

  return (
    <View style={styles.section}>
      <AppText variant="label">Ingredients you have</AppText>
      <View style={styles.entryRow}>
        <TextInput
          accessibilityLabel="Add ingredient"
          onChangeText={setInput}
          onSubmitEditing={() => trimmedInput && add({ name: trimmedInput })}
          placeholder="Type an ingredient"
          returnKeyType="done"
          style={styles.input}
          value={input}
        />
        <AppButton
          accessibilityLabel={trimmedInput ? `Add ${trimmedInput}` : 'Add typed ingredient'}
          disabled={!trimmedInput}
          onPress={() => add({ name: trimmedInput })}
        >
          Add
        </AppButton>
      </View>
      <View style={styles.wrap}>
        {ingredients.map((ingredient) => (
          <Pressable
            accessibilityLabel={`Remove ${ingredient.name}`}
            accessibilityRole="button"
            key={normalizeIngredientName(ingredient.name)}
            onPress={() => remove(ingredient)}
            style={styles.chip}
          >
            <AppText>{displayNames[normalizeIngredientName(ingredient.name)] || ingredient.name}</AppText>
            <AppText color="muted">×</AppText>
          </Pressable>
        ))}
      </View>
      {availablePantry.length > 0 ? <AppText color="muted">Add from pantry</AppText> : null}
      <View style={styles.wrap}>
        {availablePantry.map((item) => (
          <Pressable
            accessibilityLabel={`Use ${item.name} from pantry`}
            accessibilityRole="button"
            key={item.id}
            onPress={() => add(pantryIngredient(item), item.user_label || item.name)}
            style={styles.pantryChip}
          >
            <AppText>+ {item.user_label || item.name}</AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: tokens.spacing.small },
  entryRow: { flexDirection: 'row', gap: tokens.spacing.small },
  input: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    flex: 1,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.spacing.small },
  chip: {
    alignItems: 'center',
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.primary,
    borderRadius: tokens.radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: tokens.spacing.small,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  pantryChip: {
    alignItems: 'center',
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
});
