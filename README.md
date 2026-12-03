# Zero to One Teacher

Zero to One Teacher creates source-linked primers and adapts its teaching skills from passage feedback.
The teacher assumes first-year college mathematical literacy and introduces subject-specific prerequisites.
The core reading path targets 30 minutes or less.

Try the [web preview](https://zero-to-one-teacher.richardaw-projects.workers.dev).
Sample lessons require no account or API key.
Connect your OpenAI or OpenRouter API to generate and revise primers.
Your provider bills your API account for connection checks, screening, and generation.
The public app requires no access code and never uses the host's API key for your requests.

- The teacher screens technical and scientific requests before preference inference, planning, research, writing, and review.
- Generate primers through planning, research, writing, and review agents.
- Explore explanations, comparison tables, process diagrams, and optional understanding checks.
- Highlight primer content, comment in the review panel, and choose feedback to remember.
- Inspect or remove inferred teaching preferences in your profile.
- Export primers through your browser’s Save as PDF option.
- Delete saved primers from the library or reader after confirming deletion.
- Use the web client for generation and revisions.
- Explore samples, profiles, and saved primers through the [native iPhone client](apps/ios/README.md).
- Inspect the [architecture](docs/architecture.md) and [teaching principles](docs/teaching.md), and [adaptation](docs/adaptation.md).

## Run locally

Run Teacher on your computer for more control over your credentials.

1. Install Node.js 24 or later.
2. Run `git clone https://github.com/Physsionist/zero-to-one-teacher.git`.
3. Run `cd zero-to-one-teacher`.
4. Run `npm ci`.
5. Run `npm run dev`.
6. Open `http://127.0.0.1:5173`.
7. Connect your API through **Model settings**.

Local mode avoids sending your API key to the hosted Teacher server.
The local server creates its encryption secret automatically and stores encrypted credentials under the ignored `.cache/local` directory.
Your selected provider still receives your API key, prompts, and lesson content.

Hosted model connections last up to 24 hours.
**Disconnect model** removes the key from active storage and cancels unfinished primers.
Closing a tab does not disconnect.
Encrypted copies can remain in database backups.
Read the [credential privacy details](docs/deployment.md#credential-privacy) before connecting.

## Verify and deploy

1. Run `npm run check`.
2. Start the local server and run `npm run test:smoke`.
3. Follow the [deployment instructions](docs/deployment.md).

This release uses anonymous device sessions.
Your library belongs to your browser profile.
Other browser profiles cannot access your saved primers through the API.
Anyone using your browser profile can access its library.
Clearing cookies or session expiry removes access without deleting saved data.
The project does not yet provide account sign-in or automatic profile synchronization between devices.
The [library guide](docs/adaptation.md#manage-your-library) explains privacy and deletion.
Research coverage depends on accessible sources.
Model review cannot guarantee factual correctness or learning outcomes.

The project uses the [MIT license](LICENSE).
