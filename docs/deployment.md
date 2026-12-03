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
Migration `0004_guide_deletions.sql` adds deletion identifiers for safe cleanup retries.
The Worker encrypts API keys using AES-256-GCM and authenticates each connection's ownership and metadata.
Connections expire after 24 hours.
The hourly cleanup removes up to 100 expired connections and cancels their unfinished jobs.
Requests reject expired connections before cleanup runs.

The public app requires no host model key or preview access code.
Existing `OPENAI_API_KEY` and `ACCESS_CODE` secrets do not authorize public web generation.
Users connect their own OpenAI or OpenRouter API and select a compatible model.
The app checks model access and tool calling through one small provider call.
The provider can charge for that check, request screening, and subsequent agent calls.
The configured quota limits job count, not monetary spending.

## Run model connections locally

1. Install Node.js 24 or later.
2. Run `git clone https://github.com/Physsionist/zero-to-one-teacher.git`.
3. Enter the repository and run `npm ci`.
4. Run `npm run dev`.
5. Open `http://127.0.0.1:5173`.
6. Connect your model API through **Model settings**.

The local server creates its encryption secret automatically.
You do not need Cloudflare resources or a `.dev.vars` file for local testing.
An optional `MODEL_CREDENTIAL_ENCRYPTION_KEY` environment variable overrides the generated secret.
Use a unique 32-byte secret when configuring that variable.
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

## Credential privacy

### Hosted Teacher

The hosted web app sends your API key to its backend over HTTPS.
The backend stores encrypted keys in D1's `model_connections` table.
The backend uses AES-256-GCM with a fresh random 96-bit nonce for each connection.
The backend keeps its 32-byte encryption secret separately in the Worker's `MODEL_CREDENTIAL_ENCRYPTION_KEY` secret.
Authenticated metadata binds ciphertext to its connection, session, profile, provider, model, and expiry.
The backend decrypts the key when calling your selected provider.
The application operator can access keys during use and decrypt stored credentials using the Worker secret.
The app therefore requires trust in the operator.

The browser stores a random session token in an HttpOnly cookie.
The backend stores the token's SHA-256 hash.
The browser cookie lasts 30 days and does not contain your API key.
Your model connection expires separately, 24 hours after connection.
Requests reject expired model connections immediately.
Hourly cleanup deletes up to 100 expired connections per run.
Expired encrypted records can remain until cleanup processes them.
Closing your tab or browser does not delete the connection.

**Disconnect model** ends your model connection and deletes its key from the active database.
Disconnecting also cancels unfinished jobs that use the connection.
The provider can still bill requests already in progress.
Deleting active records does not erase historical database backups immediately.
Cloudflare's always-on [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) retains history for seven days on Free plans.
Paid plans retain history for 30 days.
That history can include encrypted credentials deleted from active storage.
The Worker encryption secret can decrypt those historical copies.

The API returns connection metadata without returning your key.
The app never stores your key in browser storage or URLs.
Jobs, learner profiles, workflow parameters, and stage artifacts never contain raw API keys.
The public app supports fixed provider endpoints and rejects arbitrary base URLs.

### Local Teacher

Local mode keeps your API key away from the hosted Teacher server.
Your local backend sends it directly to your selected provider.
That provider still receives your prompts and lesson content.
Provider retention policies still apply.

The local backend stores encrypted credentials in `.cache/local/teaching.sqlite`.
The backend uses `.cache/local/model-credential-key` unless you configure `MODEL_CREDENTIAL_ENCRYPTION_KEY`.
The generated secret file has owner-only permissions.
Local mode stores credentials on disk and uses the same connection expiry and disconnect behavior.
The local server has no scheduled credential cleanup.
Expired keys remain encrypted on disk until a request checks them or you disconnect.
Your machine's backups can retain local database and secret files.
Protect those files and your device.
