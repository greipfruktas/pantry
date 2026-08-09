# Privacy and data handling

This document describes the Pantry Recipe MVP's implemented data handling. A deployment must add
its operator name, support contact, jurisdiction-specific disclosures, and effective date before
release. It is an engineering description, not a substitute for legal review.

## Data inventory

| Data | Location | Purpose | Removal |
| --- | --- | --- | --- |
| Account identifier and email | Supabase Auth | Sign-in and account ownership | Explicit account deletion |
| Pantry items, profile restrictions, and preferences | Supabase Postgres | Ingredient selection and allergy/dietary rules | Row deletion or account deletion |
| Generation requests and generated recipes | Supabase Postgres | Recipe generation, safety provenance, and saved-recipe source | Account deletion |
| Personal recipes, edits, cooking history, favorites, and nutrition provenance | Supabase Postgres | Account-synced recipe library | Recipe/account deletion as exposed by the product |
| Food photos | Private `food-scans` Supabase Storage bucket | Ingredient recognition | User scan deletion, account deletion, or retention cleanup within 24 hours |
| Photo scan records and recognition results | Supabase Postgres | Track recognition status and editable candidates | User scan deletion, account deletion, or retention cleanup within 24 hours |
| Unsent non-secret form drafts | AsyncStorage/local browser storage, namespaced by account ID | Recover user input after reloads and failures | Successful submission, account deletion, or app/site storage removal |

Drafts must never contain passwords, access/refresh tokens, provider credentials, service-role
keys, or photo bytes. Authentication forms deliberately do not use persisted drafts.

## Camera and photo lifecycle

- Camera access is requested just in time, only after the user chooses **Take a photo**. Denying
  access leaves manual ingredient entry available.
- The app compresses/resizes a captured image before upload. Uploaded objects are stored at an
  authenticated owner-prefixed path in the private `food-scans` bucket.
- Recognition candidates remain editable and are not added to recipe generation until the user
  confirms them.
- Photos and scan records are retained for at most 24 hours. Cleanup uses a 23-hour expiry age by
  default, leaving a one-hour margin for the required hourly schedule. A deployment may configure a
  different positive `PHOTO_SCAN_RETENTION_HOURS` only when expiry age plus the scheduler's worst
  run interval remains no greater than 24 hours.
- `delete-expired-scans` is an owner-independent maintenance function authenticated only with the
  deployment's service-role bearer token. Schedule it at least hourly and alert on missed runs.
- Cleanup reads scan records and Storage metadata, deletes objects for expired records, deletes
  retention-expired orphan objects, and only then deletes expired records. Current records and
  current unreferenced objects are left untouched. Repeating a successful cleanup is idempotent.
- Cleanup or Storage deletion failures return a stable error and leave records available for a
  later retry; application logs do not include owner object paths.

Never expose `SUPABASE_SERVICE_ROLE_KEY` to the Expo application, browser bundle, or a scheduled
job's logs. Call the cleanup function from a secret-bearing server-side scheduler over TLS.

## User controls

The Profile screen explains photo retention and provides two explicit controls:

- **Delete stored photos** requires a separate confirmation and removes the authenticated user's
  scan rows, referenced objects, and orphan objects under that user's Storage prefix.
- **Delete account** requires the user to type the exact text `DELETE`. The service removes owned
  scan objects before scan rows and deletes the Supabase Auth user last. Database ownership and
  cascades then remove the account's pantry, restrictions, generated data, personal recipes,
  history, and favorites. A failure does not claim success and can be retried.

The account-data function authenticates the caller's JWT and derives the owner ID server-side. It
does not accept a user ID from the request body. Account deletion is irreversible, so support
personnel must not trigger it on a user's behalf without an independently verified request.

## AI providers and safety

Recipe, vision, and nutrition provider credentials are server-side secrets. Only bounded,
validated inputs are sent to those providers. Provider responses are size/time bounded and
validated before use or persistence. Client-supplied allergy data cannot weaken stored strict
exclusions. Generated food guidance is informational and does not replace medical advice; users
with serious allergies should independently verify ingredients and cross-contamination risks.

## Deployment audit

Before release, verify private bucket policies and row-level security using the pgTAP suite, invoke
retention cleanup against seeded expired/current/orphan fixtures, and record the scheduler's last
successful run and deletion counts. Confirm that application bundles contain only the public
Supabase URL and anonymous key and that no provider or service-role secret appears in tracked files.
