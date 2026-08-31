# Pantry Recipe MVP release checklist

Record the release commit, tester, date, environment, and evidence link for every item. A box may be
checked only from a clean checkout at the release commit; unavailable infrastructure is a blocker,
not a pass.

## Automated release gate

Run these commands in order:

```sh
npm test
npm run typecheck
npx supabase db reset
npx supabase test db
npm run test:edge
npx playwright test
npm run e2e:native-photo -- --check
npm run e2e:native-photo
npx expo export --platform web
npx expo export --platform ios
npx expo export --platform android
```

The deterministic native command runs both `tests/e2e/manual-mobile.yaml` and
`tests/e2e/mobile-photo.yaml` against a dedicated local Android fixture application. Do not replace
it with an unprovisioned Maestro invocation: the harness pins the emulator, rejects physical
devices/remote Supabase projects, resets local state, and supplies local providers without paid
traffic. Docker, PostgreSQL/pgTAP, a booted Android emulator, `adb`, Maestro, and the Android build
toolchain are release-gate prerequisites.

## Success-criterion evidence

| Criterion | Named check | Sign-off |
| --- | --- | --- |
| Auth isolation and password recovery | `src/features/auth/AuthProvider.test.tsx`, `src/features/auth/PasswordRecoveryScreen.test.tsx`, `supabase/tests/rls.test.sql`; manual Auth journey below | [ ] |
| Owner-scoped pantry/profile data | pantry/profile repository and screen tests; `supabase/tests/rls.test.sql`; Playwright owner-query assertions | [ ] |
| Allergy/dietary rules cannot be weakened by the client | `supabase/functions/generate-recipes/index.test.ts`, `supabase/tests/rls.test.sql`; manual Safety journey | [ ] |
| Exactly three validated recipe candidates and bounded provider failures | generation Edge tests and Saved-recipe Playwright journey | [ ] |
| Nutrition provenance, incomplete labels, precision, limits, timeouts, and throttling | nutrition domain/UI/Edge tests; `supabase/tests/nutrition_quota.test.sql`; manual Nutrition journey | [ ] |
| Recipe edits preserve trusted data and expose conflicts | recipe editor/repository/migration tests; `tests/e2e/saved-recipe.spec.ts`; manual Conflict journey | [ ] |
| Account-synced history and favorites | `tests/e2e/cross-device.spec.ts`, `tests/e2e/saved-recipe.spec.ts`, `supabase/tests/recipe_library.test.sql` | [ ] |
| Photo permission, validation, owner isolation, and deterministic native flow | photo UI/API/Edge tests; `supabase/tests/rls.test.sql`; native harness tests and both Maestro flows | [ ] |
| Draft recovery, actionable stable errors, native/web offline notice, and retained retry input | persisted-draft/form tests, ErrorState/error-copy/OfflineBanner/native-network tests, `tests/e2e/accessibility.spec.ts` | [ ] |
| Expired scans and expired orphans at any folder depth are deleted without touching current data | cleanup/recursive-list tests; seeded deployment cleanup check | [ ] |
| Explicit owner-safe scan/account deletion with a persistent upload tombstone, signed-capability guard, and final sweep | account-data Edge/API/UI/migration tests, `supabase/tests/rls.test.sql`; manual Privacy journey | [ ] |
| Keyboard order, focus restoration, live errors, headings, names, and 44px targets | UI component tests, `tests/e2e/accessibility.spec.ts`; mobile screen-reader pass | [ ] |
| Web, iOS, and Android share one schema and typed contract | TypeScript check, all three Expo exports, migration/pgTAP gate | [ ] |

## Manual QA journeys

### Auth

- [ ] Create a new account; verify confirmation copy and no password appears in storage/logs.
- [ ] Sign in with valid credentials and verify the pantry is account-specific.
- [ ] Request a password reset, open the deep link, reject a short/mismatched password, then save a
  valid password. Reusing or corrupting the link must show the expired-link screen.
- [ ] Sign out and sign into a second account; confirm no pantry, profile, recipe, or draft from the
  first account appears.

### Web manual and recovery

- [ ] On desktop and mobile-web viewports, add manual and pantry ingredients, change servings and
  optional settings, generate exactly three recipes, and verify no photo action appears on web.
- [ ] While editing each pantry/profile/cook/recipe form, reload and confirm the authenticated
  account's unsent draft returns. Submit successfully and confirm the draft no longer returns.
- [ ] Force network and rate-limit failures. Verify stable actionable copy, retained inputs, retry
  with the same input, error focus, and the offline live banner. Check keyboard order and visible
  focus from the first field through primary/cancel actions.

### Safety and nutrition

- [ ] With an active allergy, verify ambiguous composite/branded ingredients are rejected unless the
  provider supplies complete structured composition metadata and canonical allergen declarations.
  Verify saved recipe details show the exclusions captured at generation time, not the current profile.

- [ ] Store a strict allergen, attempt to omit it from a generation request, and verify exact,
  compound, alias, and packaged-food forms are blocked (for example peanut butter, whole milk,
  bread/wheat, and almond/tree nuts). Review the serious-allergy disclaimer.
- [ ] Confirm ingredient amounts/units before nutrition calculation. Verify estimated, confirmed,
  and incomplete labels, named unmatched ingredients, per-serving/full-recipe totals, decimal
  precision, loading state, and retry after a failed calculation.

### Saved recipes and synchronization

- [ ] Save a generated recipe, edit title/servings/ingredients/steps/notes, mark it cooked, and
  favorite it. Verify trusted nutrition is recalculated only for material edits. Delete one saved
  recipe through its confirmation and verify it disappears without affecting another account.
- [ ] Create a concurrent edit from another session. Verify conflict copy, focus on the conflict
  action, explicit latest-version review, and no silent overwrite.
- [ ] In two independent devices/sessions for the same account, verify cooking history and favorite
  changes appear after refresh. A second account must see neither.

### Native photo and accessibility

- [ ] Run the deterministic Android harness. Verify permission is requested only after **Take a
  photo**, denial retains manual entry, recognized candidates announce names/confidence, unchecked
  candidates cannot submit, and confirmed ingredients reach recipe generation.
- [ ] With TalkBack on Android and VoiceOver on iOS hardware/a release-equivalent test device,
  navigate every screen. Verify one useful heading, meaningful names/states, live loading/error/
  success announcements, sensible swipe order, and focus restoration after cancel/error/conflict.
- [ ] Confirm the production Android manifest does not request legacy external-storage permissions.

### Privacy

- [ ] Export account data and inspect the owner-derived JSON. Sign out, sign into a second account,
  and verify the first owner's drafts and cached forms do not appear.

- [ ] Seed one current scan, one expired scan, and one expired orphan object. Invoke scheduled
  cleanup twice; verify only expired data is removed and the second run performs zero deletions.
- [ ] Delete stored photos and verify owned rows, referenced objects, and owner-prefix orphans are
  gone at the owner root and nested folder depths while another account's data remains.
- [ ] Cancel account deletion and verify focus returns to the trigger. Confirm anything except exact
  `DELETE` is rejected. During deletion, attempt an upload from a second current session and verify
  it is rejected. In a disposable account, obtain a signed upload token before starting deletion,
  complete deletion, then verify finalizing that token is rejected and creates no object metadata.
  For resumable uploads, verify any incomplete multipart bytes expire within the configured Storage
  window and cannot finalize after the tombstone. Verify auth plus all owned product data and nested Storage objects are
  gone, and confirm a stale JWT cannot upload afterward.

## Deployment configuration

- [ ] Public build values: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
- [ ] Required Edge secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
  `RECIPE_AI_API_KEY`, `RECIPE_AI_API_URL`, `RECIPE_AI_MODEL`, `NUTRITION_API_KEY`,
  `NUTRITION_API_URL`. Optional photo overrides: `VISION_AI_API_KEY`, `VISION_AI_API_URL`,
  `VISION_AI_MODEL`.
- [ ] Configure the Groq recipe provider with
  `RECIPE_AI_API_URL=https://api.groq.com/openai/v1/chat/completions` and
  `RECIPE_AI_MODEL=openai/gpt-oss-120b`. Enter `RECIPE_AI_API_KEY` directly in Supabase Edge
  Function secrets and never commit it.
- [ ] Photo recognition reuses `RECIPE_AI_API_KEY` by default with
  `VISION_AI_API_URL=https://api.groq.com/openai/v1/chat/completions` and
  `VISION_AI_MODEL=qwen/qwen3.6-27b`. Set the optional `VISION_AI_*` secrets only to override
  that Groq configuration; never commit or expose the key in a client build.
- [ ] Configure USDA FoodData Central nutrition with
  `NUTRITION_API_URL=https://api.nal.usda.gov/fdc/v1`. Enter the personal data.gov key directly
  as `NUTRITION_API_KEY` in Supabase Edge Function secrets; never use `DEMO_KEY` in production or
  commit the key.
- [ ] Confirm `RECIPE_AI_API_KEY` exists only as a Supabase secret and the project remains on
  Groq's Free plan.
- [ ] Optional retention override: `PHOTO_SCAN_RETENTION_HOURS` (default `23`, positive maximum
  `23`). Confirm expiry age plus the scheduler's maximum interval is no greater than 24 hours.
- [ ] No secret value is committed, embedded in Expo exports, printed in logs, screenshots, or
  stored in the release report.
- [ ] Apply every tracked migration to the target Supabase project and run every pgTAP suite against
  that exact schema. Web/iOS/Android builds must point to this same project/version.
- [ ] Configure a secret-bearing server scheduler to POST `delete-expired-scans` at least hourly;
  verify a complete durable-cursor cycle stays below the one-hour retention margin at production
  volume, and alert on non-2xx results, stalled cursors/backlog, nonempty
  `photo_scan_cleanup_failures`, or a missed 24-hour deadline. Confirm failure entries clear after
  the object becomes deletable and its next cursor-cycle retry succeeds.
- [ ] Verify the `food-scans` bucket is private and production RLS/storage policies reject
  cross-owner reads/writes/deletes. Confirm the deletion tombstone trigger remains installed after
  applying Storage service upgrades.

## Final approval

- Release commit: ____________________
- Environment/project: ____________________
- Automated-gate evidence: ____________________
- Manual QA tester/date: ____________________
- Privacy/security reviewer/date: ____________________
- Product release owner/date: ____________________
