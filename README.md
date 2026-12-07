# Trustline for Make

The Trustline e-signature custom app for [Make](https://www.make.com), in the Make Apps SDK local development format (`src/makecomapp.json`).

Trustline sends documents for e-signature. Create a document from text or a PDF, and Trustline emails each signer a signing link, in a set order if you want one. When everyone has signed you get a tamper-evident signed PDF with a separate audit certificate and a hash-chained audit trail. Trustline is built to meet ESIGN Act and UETA requirements.

## What's in the app

| Component | Type | What it does |
| --- | --- | --- |
| Trustline (API key) | Connection | Bearer API key, checked with `GET /api/v1/account` |
| Watch Completed Documents | Instant trigger | Subscribes a webhook to `envelope.completed` on attach and removes it on detach. Ping events are ignored. |
| Send a Document for Signature | Action | Text or PDF, signers with optional order, message, expiry, or save as draft |
| Get a Document | Action | Status, signers and progress |
| Get Download Links | Action | Signed PDF and audit certificate links |
| List Documents | Search | Filter by status |
| Make an API Call | Universal | Any Trustline API v1 call with your connection |

API docs: https://trustline.app/docs. Create an API key at https://trustline.app/app/agents.

Plans: Solo $9/month, Team $19/month, Operator $49/month. Each starts with a 14-day trial (card required). https://trustline.app/pricing

## Develop

```sh
npm ci
npm run check        # unit tests (recorded API responses) + schema validation against the Make Apps SDK schemas
TRUSTLINE_API_KEY=tlk_... npm run test:live   # live run against https://trustline.app (or TRUSTLINE_BASE_URL)
```

The tests run the IML through a small evaluator (`test/iml.mjs`, `test/runtime.mjs`). It covers only the functions this app uses. It is not Make's engine.

For the live trigger test, set `TRUSTLINE_E2E_SIGN_CMD` to a command that signs the most recent invite sent to `$SIGN_EMAIL`. Without it, the trigger test is skipped. Set `TRUSTLINE_TEST_HOOK_URL` when Trustline can't reach localhost.

Known limit: Make IML can't reliably see the raw webhook body, so the trigger doesn't verify the `trustline-signature` HMAC. It reads only the document id and status from the payload. Look the document up with "Get a Document" before acting on it.

## Deploy to Make

1. In Make, open Custom apps and create an app named **Trustline**.
2. Put the app's id and your zone's API URL (for example `https://eu1.make.com/api`) into `origins` in `src/makecomapp.json`.
3. Create a Make API token with the SDK apps scopes and save it to `.secrets/apikey` (gitignored).
4. Use the Make Apps SDK tooling to deploy `src/` to the app (see https://developers.make.com/custom-apps-documentation).
5. Ask Make to review the app for publishing.

## License

MIT © Versatly Holdings, LLC
