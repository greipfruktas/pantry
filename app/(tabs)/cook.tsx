import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export default function CookRoute() {
  return (
    <Screen>
      <AppText variant="title">Cook</AppText>
      <AppText color="muted">Turn the ingredients you have into something worth cooking.</AppText>
    </Screen>
  );
}
