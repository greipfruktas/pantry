# Privacy and data handling

This document describes the Pantry Recipe MVP's implemented data handling. A deployment must add
its operator name, support contact, jurisdiction-specific disclosures, and effective date before
release. It is an engineering description, not a substitute for legal review.

## Data inventory

| Data | Location | Purpose | Removal |
| --- | --- | --- | --- |
| Account identifier and email | Supabase Auth | Sign-in and account ownership | Explicit account deletion |
| Deleted-account UUID tombstone | Supabase Postgres | Permanently prevent stale/signed upload capabilities from recreating scan data | Retained as a minimal security tombstone after account deletion |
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
- Users may take or select multiple photos in one review session. Each photo is recognized
  independently; duplicate candidates are merged locally before the user confirms the final list.
- Photos and scan records are retained for at most 24 hours. Cleanup uses a 23-hour expiry age by
  default, leaving a one-hour margin for the required hourly schedule. A deployment may configure
  `PHOTO_SCAN_RETENTION_HOURS` only to a positive value no greater than `23`; the function fails
  closed for larger or invalid values.
- `delete-expired-scans` is an owner-independent maintenance function authenticated only with the
  deployment's service-role bearer token. Schedule it at least hourly and alert on missed runs.
- Cleanup processes one bounded, durable-checkpointed keyset page of scan records and Storage
  metadata per invocation (independent of folder depth). For each removable path it deletes the
  matching expired records before deleting the Storage object, so a failed object deletion remains
  discoverable on retry; it also removes retention-expired orphan objects and independently clears
  expired rows whose object is already absent. A path still referenced by a current record is
  retained. Current records and current unreferenced objects are left untouched. Repeating a
  successful cleanup is idempotent.
- Schedule frequently enough that a complete checkpoint cycle fits inside the one-hour margin
  between the 23-hour cutoff and the 24-hour promise. At the default 1,000-object/1,000-row page,
  monitor backlog and cursor-cycle duration and increase invocation frequency before a cycle reaches
  one hour; alert on partial failures or stalled cursors.
- Cleanup or Storage deletion failures return a stable error, durably record the failed object for
  monitoring, and retry it on the next bounded cursor cycle without starving unrelated rows. The
  matching expired database record may already be gone when its orphaned Storage object is retried;
  application logs do not include owner object paths.

Never expose `SUPABASE_SERVICE_ROLE_KEY` to the Expo application, browser bundle, or a scheduled
job's logs. Call the cleanup function from a secret-bearing server-side scheduler over TLS.

## User controls

The Profile screen explains photo retention and provides explicit export, deletion, and sign-out controls:

- **Export account data** downloads/shares an owner-derived JSON snapshot of pantry items,
  restrictions, and personal recipes. The RPC derives ownership from the authenticated session.
- **Delete stored photos** requires a separate confirmation and removes the authenticated user's
  scan rows, referenced objects, and orphan objects under that user's Storage prefix.
- **Delete account** requires the user to type the exact text `DELETE`. The service removes owned
  scan objects before scan rows and deletes the Supabase Auth user last. Before deletion it writes
  a service-controlled tombstone that blocks Storage inserts/updates from both current and stale
  JWTs, waits for earlier Storage writes to finish, and recursively sweeps owner objects twice.
  A narrow database trigger rejects final object creation from a signed or resumable upload
  capability issued before deletion began. A pre-existing resumable capability can still append to
  Storage's temporary multipart area until the Storage service expires it, but it cannot complete
  into `storage.objects`; this temporary area is not exposed by the public Storage cleanup API.
  Deployments must keep the Storage resumable-upload expiry at or below its one-hour default and
  monitor temporary-upload cleanup. The tombstone intentionally remains after Auth deletion.
  Database ownership and cascades remove the account's pantry, restrictions, generated data,
  personal recipes, history, and favorites.
- **Sign out** clears the active session without deleting server data. Individual saved recipes
  also have a separate confirmed delete action whose owner is derived by the server.

Local drafts are normally cleared only after the server confirms account deletion, so a definite
remote rejection preserves recovery data. If the deletion response is lost or times out, the
outcome is ambiguous: the app takes the privacy-first path of retiring local drafts and signing out,
then tells the user to sign in again to verify deletion and retry if the account remains. Local
draft/session cleanup is best effort and never changes a confirmed server deletion into a false
failure; the signed-out screen carries any cleanup warning across the auth transition.

The account-data function authenticates the caller's JWT and derives the owner ID server-side. It
does not accept a user ID from the request body. Account deletion is irreversible, so support
personnel must not trigger it on a user's behalf without an independently verified request.

## AI providers and safety

Recipe, vision, and nutrition provider credentials are server-side secrets. Only bounded,
validated inputs are sent to those providers. Provider responses are size/time bounded and
validated before use or persistence. Client-supplied allergy data cannot weaken stored strict
exclusions. Major-allergen taxonomy and alias matching covers compound/common packaged-food names;
the recipe UI still requires label and cross-contamination verification. Generated food guidance is informational and does not replace medical advice; users
with serious allergies should independently verify ingredients and cross-contamination risks.

## Deployment audit

Before release, verify private bucket policies and row-level security using the pgTAP suite, invoke
retention cleanup against seeded expired/current/orphan fixtures, and record the scheduler's last
successful run and deletion counts. Verify a privileged insert cannot bypass an account tombstone,
including finalizing a previously issued upload capability, and verify incomplete multipart data
expires within the configured Storage window. Confirm that application bundles
contain only the public Supabase URL and anonymous key and that no provider or service-role secret
appears in tracked files.
