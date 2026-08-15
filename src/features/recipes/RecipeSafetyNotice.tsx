import { useEffect, useState } from 'react';

import { AppText } from '@/src/ui/Text';

export function RecipeSafetyNotice({ ownerId }: { ownerId?: string }) {
  const [allergens, setAllergens] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    if (ownerId) void import('@/src/features/profile/profile-repository').then(({ profileRepository }) => (
      profileRepository.getRestrictions(ownerId)
    )).then((value) => {
      if (active) setAllergens(value.allergens);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [ownerId]);
  return (
    <AppText accessibilityRole="alert" color="muted">
      Active allergy exclusions: {allergens.length > 0 ? allergens.join(', ') : 'none saved'}.
      {' '}Always verify packaged-food labels and cross-contamination risks.
    </AppText>
  );
}
