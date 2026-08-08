import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/src/features/auth/AuthProvider';
import { AppButton } from '@/src/ui/Button';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { RestrictionForm } from './RestrictionForm';
import { profileRepository, type ProfileRestrictions } from './profile-repository';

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

  if (restrictionsQuery.isLoading) {
    return (
      <Screen>
        <AppText variant="title">Profile</AppText>
        <AppText color="muted">Loading restrictions…</AppText>
      </Screen>
    );
  }

  if (restrictionsQuery.isError || !restrictionsQuery.data) {
    return (
      <Screen>
        <AppText variant="title">Profile</AppText>
        <AppText accessibilityRole="alert">Could not load your restrictions.</AppText>
        <AppButton
          accessibilityLabel="Retry loading restrictions"
          onPress={() => void restrictionsQuery.refetch()}
        >
          Retry
        </AppButton>
      </Screen>
    );
  }

  return (
    <Screen>
      <AppText variant="title">Profile</AppText>
      <AppText color="muted">Manage dietary needs and account settings.</AppText>
      <RestrictionForm
        initialValue={restrictionsQuery.data}
        key={JSON.stringify(restrictionsQuery.data)}
        onSave={(restrictions) => {
          saveRestrictions.mutate(restrictions);
          return Promise.resolve();
        }}
        saving={saveRestrictions.isPending}
      />
      {saveRestrictions.isError ? <AppText accessibilityRole="alert">Could not save your restrictions.</AppText> : null}
    </Screen>
  );
}
