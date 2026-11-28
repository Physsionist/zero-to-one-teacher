# Zero to One Teacher for iPhone

The SwiftUI client connects to the same private workspace API as the web app.
The client requires iOS 17 and Xcode 15 or later.
The project uses no third-party packages.
The client uses the repository's [MIT license](../../LICENSE).

## Run

1. Start the backend using the [project instructions](../../README.md).
2. Open `apps/ios/FirstPrinciples.xcodeproj` in Xcode.
3. Select the shared `FirstPrinciples` scheme and an iPhone simulator.
4. Run the app.
5. Open Settings and connect to `http://localhost:5173`.
6. Enter your workspace access code if your server requires one.
7. Open a sample or ask a question.

## Physical iPhone

1. Choose your signing team and a unique bundle identifier in Xcode.
2. Deploy your backend using the [deployment instructions](../../docs/deployment.md).
3. Run the app on your iPhone.
4. Enter your deployed HTTPS address in Settings.

Follow the [local network instructions](docs/device-development.md) to connect your iPhone to your development server.

Use HTTPS for hosted backends.
The app rejects remote HTTP addresses.
API keys stay on the backend.
The app shares cookies across requests and app launches.
Safari and the app maintain separate cookie stores.
The project does not synchronize profiles between devices.

## Included

- Zero-shot topic and question prompts.
- Generation progress and pending-job recovery after relaunch.
- Private primer library and complete native structured reader.
- Comparison tables, process diagrams, expandable explanations, and optional reasoning checks.
- Evidence excerpts, source links, and provenance.
- Optional feedback with idempotent submission.
- Editable teaching profile, saved learning notes, and profile reset.
- Revision requests that preserve the original primer.

## Validation

1. Install backend dependencies using the [project instructions](../../README.md).
2. Run `sh apps/ios/scripts/check-models.sh` from the repository root.
3. Run `swiftc -parse apps/ios/FirstPrinciples/*.swift` from the repository root.

The check decodes both real sample guides and verifies every block type.
The check also verifies citations, backend addresses, and optional feedback encoding.
The check preserves publication dates and localizes timestamps.
The check makes no network requests.
Current validation covers Swift syntax, wire models, and project metadata.
Simulator builds, device builds, signing, and accessibility checks remain unverified.
The project is a development client, not an App Store release.
