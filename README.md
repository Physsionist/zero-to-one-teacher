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
- Use the web client for generation and revisions.
- Explore samples, profiles, and saved primers through the [native iPhone client](apps/ios/README.md).
- Inspect the [architecture](docs/architecture.md) and [teaching principles](docs/teaching.md), and [adaptation](docs/adaptation.md).

## Run locally

1. Install Node.js 24 or later.
2. Run `npm ci`.
3. Copy `.env.example` to `.dev.vars`.
4. Configure the encryption secret using the [deployment instructions](docs/deployment.md).
5. Run `npm run dev`.
6. Open `http://127.0.0.1:5173`.

Sample lessons work without model credentials or an encryption secret.
The web app checks tool calling when you connect a model API.
The server encrypts your API key and expires the connection after 24 hours.
The browser never saves your API key in browser storage.
Disconnecting removes the stored key and cancels unfinished primers.
The local server stores private data under the ignored `.cache/local` directory.

## Verify and deploy

1. Run `npm run check`.
2. Start the local server and run `npm run test:smoke`.
3. Follow the [deployment instructions](docs/deployment.md).

This release uses anonymous device sessions.
The project does not yet provide account sign-in or automatic profile synchronization between devices.
Research coverage depends on accessible sources.
Model review cannot guarantee factual correctness or learning outcomes.

The project uses the [MIT license](LICENSE).
