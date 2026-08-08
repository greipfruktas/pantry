import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { usePantry } from '@/src/features/pantry/use-pantry';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { GenerationSettings } from './GenerationSettings';
import { IngredientPicker } from './IngredientPicker';

export interface CookDraft {
  ingredients: IngredientInput[];
  servings: number;
  allowOptional: boolean;
  dietaryOverrideIds: string[];
}

export interface CookScreenProps {
  onSubmit?: (draft: CookDraft) => void;
}

export function CookScreen({ onSubmit }: CookScreenProps) {
  const { items, loading } = usePantry();
  const [ingredients, setIngredients] = useState<IngredientInput[]>([]);
  const [servings, setServings] = useState('1');
  const [allowOptional, setAllowOptional] = useState(false);

  function submit() {
    const parsedServings = Number.parseInt(servings, 10);
    onSubmit?.({
      ingredients,
      servings: Number.isFinite(parsedServings) && parsedServings > 0 ? parsedServings : 1,
      allowOptional,
      dietaryOverrideIds: [],
    });
  }

  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText variant="title">What can we cook?</AppText>
        <AppText color="muted">Choose what you have and we’ll turn it into recipe ideas.</AppText>
      </View>
      <IngredientPicker ingredients={ingredients} onChange={setIngredients} pantryItems={items} />
      <GenerationSettings
        allowOptional={allowOptional}
        onAllowOptionalChange={setAllowOptional}
        onServingsChange={setServings}
        servings={servings}
      />
      <AppButton
        accessibilityLabel="Find recipes"
        disabled={ingredients.length === 0}
        onPress={submit}
        style={styles.primaryAction}
      >
        Find recipes
      </AppButton>
      <View style={styles.summary}>
        <AppText variant="label">Pantry</AppText>
        <AppText color="muted">
          {loading ? 'Checking your pantry…' : `${items.length} ${items.length === 1 ? 'item' : 'items'} ready to use`}
        </AppText>
      </View>
      <View style={styles.summary}>
        <AppText variant="label">Recent recipes</AppText>
        <AppText color="muted">No cooked recipes yet.</AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignSelf: 'center',
    maxWidth: 720,
    width: '100%',
  },
  hero: { gap: tokens.spacing.small, marginBottom: tokens.spacing.small },
  primaryAction: { marginVertical: tokens.spacing.small },
  summary: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.xsmall,
    padding: tokens.spacing.medium,
  },
});
