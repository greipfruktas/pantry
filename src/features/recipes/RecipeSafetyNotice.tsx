import { AppText } from '@/src/ui/Text';

export function RecipeSafetyNotice({ excludedAllergens }: { excludedAllergens: readonly string[] }) {
  return (
    <AppText accessibilityRole="alert" color="muted">
      Allergy exclusions captured when generated: {excludedAllergens.length > 0 ? excludedAllergens.join(', ') : 'none'}.
      {' '}Always verify packaged-food labels and cross-contamination risks.
    </AppText>
  );
}
