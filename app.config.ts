import type { ConfigContext, ExpoConfig } from 'expo/config';

const PRODUCTION_ANDROID_APP_ID = 'com.pantryrecipe.app';
export const NATIVE_PHOTO_FIXTURE_APP_ID = 'com.pantryrecipe.fixture';

export function resolveAndroidApplicationId(
  environment: Record<string, string | undefined> = process.env,
): string {
  if (
    environment.E2E_NATIVE_PHOTO_BUILD === '1' &&
    environment.NODE_ENV === 'production'
  ) {
    throw new Error('The native photo fixture application ID is forbidden in production builds');
  }
  return environment.E2E_NATIVE_PHOTO_BUILD === '1'
    ? NATIVE_PHOTO_FIXTURE_APP_ID
    : PRODUCTION_ANDROID_APP_ID;
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? 'Pantry Recipe',
  slug: config.slug ?? 'pantry-recipe',
  android: {
    ...config.android,
    package: resolveAndroidApplicationId(),
  },
});
