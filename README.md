# Zero to One Teacher

Zero to One Teacher creates source-linked primers and adapts its teaching skills from passage feedback.
The teacher assumes first-year college mathematical literacy and introduces subject-specific prerequisites.
The core reading path targets 30 minutes or less.

Try the [web preview](https://zero-to-one-teacher.richardaw-projects.workers.dev).
Sample lessons require no access code.
Live generation requires the preview owner's access code.

- Generate primers through planning, research, writing, and review agents.
- Explore explanations, comparison tables, process diagrams, and optional understanding checks.
- Highlight primer content, comment in the review panel, and choose feedback to remember.
- Inspect or remove inferred teaching preferences in your profile.
- Export primers through your browser’s Save as PDF option.
- Use the web client or the [native iPhone client](apps/ios/README.md).
- Inspect the [architecture](docs/architecture.md) and [teaching principles](docs/teaching.md), and [adaptation](docs/adaptation.md).

## Run locally

1. Install Node.js 24 or later.
2. Run `npm ci`.
3. Copy `.env.example` to `.dev.vars`.
4. Add your model API key and a preview access code for live generation.
5. Run `npm run dev`.
6. Open `http://127.0.0.1:5173`.

Sample lessons work without model credentials.
The local server stores private data under the ignored `.cache/local` directory.

## Verify and deploy

1. Run `npm run check`.
2. Start the local server and run `npm run test:smoke`.
3. Follow the [deployment instructions](docs/deployment.md).

This initial release uses anonymous device sessions and a shared preview access code.
The project does not yet provide account sign-in or automatic profile synchronization between devices.
Research coverage depends on accessible sources.
Model review cannot guarantee factual correctness or learning outcomes.

The project uses the [MIT license](LICENSE).
