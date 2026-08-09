# End-to-end tests

## Native photo journey

The native photo harness starts and resets the local Supabase stack, starts deterministic local
vision and recipe HTTP fixtures, recreates the test account, builds and launches the development
client, then runs `manual-mobile.yaml` and `mobile-photo.yaml` with Maestro. The first flow covers
manual entry plus synced history/favorites; the second covers permission, photo confirmation, and
generation. The harness never calls a paid provider.

Prerequisites are Docker, a booted Android Emulator with a usable camera scene, the Android native
build toolchain, `adb`, and Maestro on `PATH`. Set `E2E_ANDROID_DEVICE` to its explicit adb serial
(for example `emulator-5554`). The preflight targets that serial for both Expo and Maestro, verifies
it is online with `ro.kernel.qemu=1`, and rejects physical devices. iOS Simulator cannot launch the
camera through Expo Image Picker, so this harness rejects an iOS target before resetting state.
Check the tracked defaults and local tool availability without starting anything:

```sh
npm run e2e:native-photo -- --check
```

Run the complete journey with the single command:

```sh
npm run e2e:native-photo
```

The tracked `native-photo.env.example` defines the dedicated fixture-only `APP_ID`, explicit emulator
serial, fixture account credentials, ports, platform, and provider credential. To override them,
copy it outside version control and set `E2E_ENV_FILE=/path/to/file`. Preflight accepts only the
dedicated `com.pantryrecipe.fixture` package, the Android emulator host URL
`http://10.0.2.2:54321`, and the local Docker-to-host fixture URL. These checks run before any
database reset, native build, application launch, or Maestro `clearState` action.

This command is intentionally destructive only to this project's local Supabase stack: it runs a
database reset and deletes/recreates the named local fixture account before the flow. The fixture
provider and provisioning utility live under `tests/e2e`; the application runtime and deployed Edge
Functions have no fixture-provider branch. `app.config.ts` selects the fixture Android application
ID only for the harness build, while ordinary production configuration remains
`com.pantryrecipe.app`. Production provider behavior therefore cannot be enabled by an E2E
environment variable.

## Browser journeys

`npx playwright test` runs mobile-web and desktop-web projects. The suite includes manual pantry
input, the full saved-recipe journey, owner-scoped request assertions, two isolated browser contexts
for cross-device history/favorite sync, and keyboard/screen-reader/offline/error-focus checks. The
requests are deterministic route fixtures and must still assert authenticated owner boundaries;
they do not replace the Docker-backed migration and pgTAP gate.

When Playwright's bundled Chromium is unavailable, point it at an approved system Chrome binary:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  npx playwright test
```

Manual and automated release evidence is mapped in `docs/release-checklist.md`.
