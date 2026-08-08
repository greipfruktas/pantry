import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export default function PantryRoute() {
  return (
    <Screen>
      <AppText variant="title">Pantry</AppText>
      <AppText color="muted">Keep track of ingredients ready to use.</AppText>
    </Screen>
  );
}
