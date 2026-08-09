# End-to-end tests

## Native photo journey

The native photo harness starts and resets the local Supabase stack, starts deterministic local
vision and recipe HTTP fixtures, recreates the test account, builds and launches the development
client, then runs `mobile-photo.yaml` with Maestro. It never calls a paid provider.

Prerequisites are Docker, a booted Android Emulator with a usable camera scene, the Android native
build toolchain, and Maestro on `PATH`. iOS Simulator cannot launch the camera through Expo Image
Picker, so this harness rejects an iOS target before resetting state. Check the tracked defaults and
local tool availability without starting anything:

```sh
npm run e2e:native-photo -- --check
```

Run the complete journey with the single command:

```sh
npm run e2e:native-photo
```

The tracked `native-photo.env.example` defines `APP_ID`, the fixture account credentials, ports,
platform, and provider credential. To override them, copy it outside version control and set
`E2E_ENV_FILE=/path/to/file`. The tracked environment selects the supported Android target.

This command is intentionally destructive only to this project's local Supabase stack: it runs a
database reset and deletes/recreates the named local fixture account before the flow. The fixture
provider and provisioning utility live under `tests/e2e`; the application and deployed Edge
Functions have no fixture-mode branch. Production provider behavior therefore cannot be enabled by
an E2E environment variable.
