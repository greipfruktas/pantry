import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export default function RecipesRoute() {
  return (
    <Screen>
      <AppText variant="title">Recipes</AppText>
      <AppText color="muted">Your saved recipes will live here.</AppText>
    </Screen>
  );
}
