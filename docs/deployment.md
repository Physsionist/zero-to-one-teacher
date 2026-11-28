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

## Configure live generation

1. Set `OPENAI_API_KEY` using `npx wrangler secret put OPENAI_API_KEY`.
2. Set a strong preview code using `npx wrangler secret put ACCESS_CODE`.
3. Choose `OPENAI_MODEL` in `wrangler.jsonc`.
4. Keep `DAILY_LIVE_LIMIT` within your intended preview budget.

The API requires the preview code before making model calls.
The default quota permits ten live jobs across the deployment each day.
The quota limits job count rather than exact monetary spending.

## Publish and verify

1. Run `npm run deploy`.
2. Open the returned HTTPS address.
3. Open a sample lesson and submit feedback.
4. Unlock live generation and request a focused primer.
5. Confirm the guide records its sources and research cutoff.
6. Configure the iPhone client with the same HTTPS address.

Each device currently has a separate anonymous profile.
The project requires account authentication before offering synchronized personal profiles.
The API keeps private lessons behind ownership checks.
The deployment serves the web interface publicly.
