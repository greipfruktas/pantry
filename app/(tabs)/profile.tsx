import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export default function ProfileRoute() {
  return (
    <Screen>
      <AppText variant="title">Profile</AppText>
      <AppText color="muted">Manage dietary needs and account settings.</AppText>
    </Screen>
  );
}
