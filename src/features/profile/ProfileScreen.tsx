import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/src/features/auth/AuthProvider';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { RestrictionForm } from './RestrictionForm';
import { profileRepository, type ProfileRestrictions } from './profile-repository';

const EMPTY_RESTRICTIONS: ProfileRestrictions = { allergens: [], dietaryPreferences: [] };

export function ProfileScreen() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const restrictionsQuery = useQuery({
    enabled: Boolean(user),
    queryFn: () => profileRepository.getRestrictions(user!.id),
    queryKey: ['profile-restrictions', user?.id],
  });
  const saveRestrictions = useMutation({
    mutationFn: (restrictions: ProfileRestrictions) => profileRepository.saveRestrictions(user!.id, restrictions),
    onSuccess: (restrictions) => {
      queryClient.setQueryData(['profile-restrictions', user?.id], restrictions);
    },
  });

  if (!user) {
    return (
      <Screen>
        <AppText variant="title">Profile</AppText>
        <AppText color="muted">Sign in to manage dietary needs and account settings.</AppText>
      </Screen>
    );
  }

  return (
    <Screen>
      <AppText variant="title">Profile</AppText>
      <AppText color="muted">Manage dietary needs and account settings.</AppText>
      {restrictionsQuery.isLoading ? <AppText color="muted">Loading restrictions…</AppText> : null}
      {restrictionsQuery.isError ? <AppText accessibilityRole="alert">Could not load your restrictions.</AppText> : null}
      <RestrictionForm
        initialValue={restrictionsQuery.data ?? EMPTY_RESTRICTIONS}
        key={JSON.stringify(restrictionsQuery.data ?? EMPTY_RESTRICTIONS)}
        onSave={async (restrictions) => {
          await saveRestrictions.mutateAsync(restrictions);
        }}
        saving={saveRestrictions.isPending}
      />
      {saveRestrictions.isError ? <AppText accessibilityRole="alert">Could not save your restrictions.</AppText> : null}
    </Screen>
  );
}
