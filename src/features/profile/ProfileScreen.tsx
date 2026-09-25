import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useAuth } from '@/src/features/auth/AuthProvider';
import { AppButton } from '@/src/ui/Button';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { RestrictionForm } from './RestrictionForm';
import { PrivacyControls } from './PrivacyControls';
import { profileRepository, type ProfileRestrictions } from './profile-repository';

export function ProfileScreen() {
  const { signOut, user } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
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
        <AppText accessibilityRole="header" variant="title">Profile</AppText>
        <AppText color="muted">Sign in to manage dietary needs and account settings.</AppText>
      </Screen>
    );
  }

  const signOutControl = (
    <>
      <AppButton
        accessibilityLabel="Sign out"
        loading={signingOut}
        onPress={() => {
          setSignOutError(false);
          setSigningOut(true);
          void signOut().catch(() => setSignOutError(true)).finally(() => setSigningOut(false));
        }}
      >
        Sign out
      </AppButton>
      {signOutError ? <AppText accessibilityRole="alert">Could not sign out. Try again.</AppText> : null}
    </>
  );

  if (restrictionsQuery.isLoading) {
    return (
      <Screen>
        <AppText accessibilityRole="header" variant="title">Profile</AppText>
        <AppText color="muted">Loading restrictions…</AppText>
        {signOutControl}
      </Screen>
    );
  }

  if (restrictionsQuery.isError || !restrictionsQuery.data) {
    return (
      <Screen>
        <AppText accessibilityRole="header" variant="title">Profile</AppText>
        <AppText accessibilityRole="alert">Could not load your restrictions.</AppText>
        <AppButton
          accessibilityLabel="Retry loading restrictions"
          onPress={() => void restrictionsQuery.refetch()}
        >
          Retry
        </AppButton>
        {signOutControl}
      </Screen>
    );
  }

  return (
    <Screen>
      <AppText accessibilityRole="header" variant="title">Profile</AppText>
      <AppText color="muted">Manage dietary needs and account settings.</AppText>
      <RestrictionForm
        draftName="profile-restrictions"
        initialValue={restrictionsQuery.data}
        key={JSON.stringify(restrictionsQuery.data)}
        onSave={(restrictions) => saveRestrictions.mutateAsync(restrictions).then(() => undefined)}
        ownerId={user.id}
        saving={saveRestrictions.isPending}
      />
      <PrivacyControls ownerId={user.id} />
      {signOutControl}
    </Screen>
  );
}
