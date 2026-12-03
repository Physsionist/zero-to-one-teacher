# Deploy to Cloudflare

## Prepare resources

1. Install dependencies with `npm ci`.
2. Sign in using `npx wrangler login`.
3. Create a D1 database named `teaching-agent-db`.
4. Record the D1 database identifier in `wrangler.jsonc`.
5. Confirm the Worker name and account before deployment.
6. Run `npm run db:remote`.

The deployment requires Workers, Workflows, and D1 access.
Cloudflare may require account activation for individual products.

## Configure model connections

1. Generate a 32-byte encryption secret using `openssl rand -base64 32`.
2. Store the output using `npx wrangler secret put MODEL_CREDENTIAL_ENCRYPTION_KEY`.
3. Keep `DAILY_LIVE_LIMIT` within your intended job quota.
4. Confirm that `wrangler.jsonc` schedules hourly connection cleanup.

The Worker requires a valid encryption secret before accepting model connections.
Sample lessons work without that secret.
Migration `0003_model_connections.sql` creates encrypted connection storage and job mappings.
The Worker encrypts API keys using AES-GCM and authenticates each connection's ownership and metadata.
Connections expire after 24 hours.
The hourly cleanup removes expired connections and cancels their unfinished jobs.
Requests reject expired connections before cleanup runs.

The public app requires no host model key or preview access code.
Existing `OPENAI_API_KEY` and `ACCESS_CODE` secrets do not authorize public web generation.
Users connect their own OpenAI or OpenRouter API and select a compatible model.
The app checks model access and tool calling through one small provider call.
The provider can charge for that check, request screening, and subsequent agent calls.
The configured quota limits job count, not monetary spending.

## Run model connections locally

1. Copy `.env.example` to `.dev.vars`.
2. Generate a separate encryption secret using `openssl rand -base64 32`.
3. Set `MODEL_CREDENTIAL_ENCRYPTION_KEY` in `.dev.vars` to that output.
4. Run `npm run dev`.
5. Open the web app and connect your model API.

The repository ignores `.dev.vars` and local private data.
Never commit actual encryption secrets or provider API keys.
The browser clears the API key field after connecting.
The browser never saves that key in localStorage, sessionStorage, or URLs.

## Publish and verify

1. Run `npm run deploy`.
2. Open the returned HTTPS address.
3. Open a sample lesson and submit feedback.
4. Connect your model API through the web app.
5. Request a focused technical or scientific primer.
6. Confirm the guide records its sources and research cutoff.
7. Disconnect and confirm that the app stops unfinished primers.
8. Configure the iPhone client for samples using the same HTTPS address.

Each device currently has a separate anonymous profile.
The project requires account authentication before offering synchronized personal profiles.
The API keeps private lessons behind ownership checks.
The deployment serves the web interface publicly.
The native client currently lacks the web app's model connection flow.

## Explain credential handling

The web app sends API keys through the backend over HTTPS.
The backend decrypts keys when calling the selected provider.
The application operator can access credentials during runtime.
The app therefore does not provide client-only credential handling.
Disconnecting deletes the encrypted credential and cancels unfinished jobs.
The provider can still bill requests already in progress.
The public app supports fixed provider endpoints and rejects arbitrary base URLs.
