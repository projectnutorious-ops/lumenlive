# Render verification checklist for LumenLive

Use this checklist after deploying LumenLive to Render. Complete the migration checks before testing live streaming.

## 1. Confirm the Render service and deployment

- [ ] The Render service points to the intended GitHub repository and branch.
- [ ] The service uses Node.js 22 or newer.
- [ ] The build command is equivalent to `pnpm install --frozen-lockfile && pnpm build`.
- [ ] The start command is `pnpm start` or `node dist/index.js`.
- [ ] Render has detected the service port from `PORT`, or the service is configured to use Render's assigned port.
- [ ] The latest deploy completed without build errors.
- [ ] The deploy logs show the server listening on `0.0.0.0`.
- [ ] The deployment is using `NODE_ENV=production`.

## 2. Verify Render environment variables

Check the Render service's Environment page. Do not paste secret values into tickets, logs, or chat.

- [ ] `DATABASE_URL` points to the intended MySQL-compatible production or staging database.
- [ ] `MANUS_PROJECT_ID` is set to the intended Manus project.
- [ ] `MANUS_JWT_SECRET` is set. Keep it stable across deploys if existing sessions must remain valid.
- [ ] `MANUS_OAUTH_API_URL` points to the correct Manus OAuth service.
- [ ] `MANUS_API_URL` is set if the application uses Manus-backed storage, maps, image generation, voice transcription, LLM, or heartbeat features.
- [ ] `MANUS_API_KEY` is set if `MANUS_API_URL` is used.
- [ ] `LIVEKIT_URL` is set to the LiveKit server URL, normally beginning with `wss://`.
- [ ] `LIVEKIT_API_KEY` is set as a server-side secret.
- [ ] `LIVEKIT_API_SECRET` is set as a server-side secret.
- [ ] `OWNER_OPEN_ID` is set only if the deployment uses the owner identity hint.
- [ ] No production variable uses the GitHub Actions values `lumenlive_ci` or `ci-only-root-password`.
- [ ] No LiveKit API secret or Manus API key is prefixed with `VITE_` or otherwise exposed to browser code.
- [ ] Render has redeployed after environment-variable changes.

### Manus keys to copy into Render

Add the following keys under **Render → Service → Environment**. Copy the values from the LumenLive Manus project environment or secrets settings. The checklist names the required keys but intentionally does not contain their secret values.

| Render key            | Manus value to use                             | Secret in Render?  | Use                                                                                           |
| --------------------- | ---------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------- |
| `MANUS_PROJECT_ID`    | The LumenLive Manus project identifier         | No                 | Identifies the Manus project used by the application and browser-safe runtime configuration.  |
| `MANUS_JWT_SECRET`    | The existing Manus session-signing secret      | Yes                | Signs and verifies application sessions. Keep it unchanged when preserving existing sessions. |
| `MANUS_OAUTH_API_URL` | The Manus OAuth service URL                    | No                 | Handles Manus authentication and OAuth session operations.                                    |
| `MANUS_API_URL`       | The Manus runtime/API service URL              | No                 | Used by Manus-backed storage, maps, image generation, voice, LLM, and heartbeat helpers.      |
| `MANUS_API_KEY`       | The server-side Manus API key for this project | Yes                | Authenticates server-to-Manus API requests.                                                   |
| `OWNER_OPEN_ID`       | The configured owner identity, if used         | Treat as sensitive | Optional owner identity hint used by the application.                                         |

- [ ] The `MANUS_PROJECT_ID` belongs to LumenLive, not another Manus project.
- [ ] The `MANUS_JWT_SECRET` matches the existing deployment if current sessions must remain valid.
- [ ] `MANUS_API_KEY` was copied into Render's secret-value field and was not placed in source control.
- [ ] `MANUS_API_URL` and `MANUS_OAUTH_API_URL` use the exact URLs supplied by the Manus project configuration.
- [ ] No value includes surrounding quotation marks unless the value itself requires them.
- [ ] No Manus key is added to client-side `VITE_` variables.
- [ ] Render's deploy log does not print any Manus secret.

## 3. Prepare for database migration verification

- [ ] Confirm the target database host, database name, and account before running migrations.
- [ ] Confirm that `DATABASE_URL` includes the database name.
- [ ] Confirm the Render database user can create or alter the required tables and indexes.
- [ ] Take a database backup or confirm the provider's recovery point before a production migration.
- [ ] Review the checked-in SQL files in `drizzle/` and identify the latest migration.
- [ ] Apply migrations to staging first when staging is available.
- [ ] Do not point a migration command at the GitHub Actions database or a developer's local database by mistake.
- [ ] Do not use the CI-only database URL from `.github/workflows/livekit-reconcile-mysql.yml` for Render.

## 4. Run and verify Drizzle migrations

Run the migration command from the Render shell or as a controlled one-time deploy/pre-deploy command:

```bash
pnpm db:migrate
```

- [ ] The command exits with status 0.
- [ ] The logs show each migration completing without an SQL error.
- [ ] The migration process is not still running after the command returns.
- [ ] The application starts successfully after migration completion.
- [ ] Re-running `pnpm db:migrate` is clean or reports that the database is already up to date.
- [ ] The application can read and write the main tables after migration.
- [ ] The migration did not drop or truncate production data.
- [ ] If a migration failed, the failure and database state were recorded before attempting a retry.

For a direct schema check, use a read-only database client and verify the tables required by the application, including the live-session, live-broadcast, and broadcast-event tables. Confirm that the migration history table contains the checked-in migrations that were applied.

## 5. Verify the Render health endpoint

Replace `<render-host>` with the deployed Render hostname.

```bash
curl -fsS https://<render-host>/api/health
```

Expected response:

```json
{ "status": "ok" }
```

- [ ] The health request returns HTTP 200.
- [ ] The response is valid JSON with `status` equal to `ok`.
- [ ] Render does not repeatedly restart the service.
- [ ] There are no startup errors for `DATABASE_URL`, Manus authentication, or LiveKit configuration.

## 6. Verify Manus authentication and application access

- [ ] Open the deployed application in a private browser window.
- [ ] Complete the Manus login flow.
- [ ] Confirm the callback returns to the Render application rather than a local or preview URL.
- [ ] Confirm an authenticated creator can load the creator studio.
- [ ] Confirm an authenticated viewer can load a live-session page.
- [ ] Confirm cookies use the deployed HTTPS origin.
- [ ] Confirm existing sessions behave as expected after deployment if `MANUS_JWT_SECRET` was preserved.

## 7. Verify LiveKit configuration

In the LiveKit dashboard or deployment settings:

- [ ] The LiveKit project is active.
- [ ] `LIVEKIT_URL` matches the project endpoint.
- [ ] The API key and secret belong to the same LiveKit project.
- [ ] The allowed origins or equivalent LiveKit settings include the Render application origin when required.
- [ ] The LiveKit webhook destination is configured as:

```text
https://<render-host>/api/livekit/webhook
```

- [ ] The webhook is configured to send room-finished events.
- [ ] The webhook uses the correct LiveKit signing credentials.
- [ ] The webhook endpoint is reachable over HTTPS.

## 8. Verify creator publishing

- [ ] Sign in as a creator.
- [ ] Start a new live session.
- [ ] Confirm the server creates or reuses the expected LiveKit room.
- [ ] Confirm the creator receives a publisher token.
- [ ] Confirm the browser connects to LiveKit without a WebSocket or authorization error.
- [ ] Confirm the creator's camera and microphone permission prompts work.
- [ ] Confirm the creator's audio and video appear in the local preview.
- [ ] Confirm the LiveKit dashboard shows the participant and room.
- [ ] Confirm the database records the expected live session and broadcast state.
- [ ] Confirm no API secret, signed token, or database URL appears in browser developer tools or rendered page source.

## 9. Verify viewer playback

- [ ] Open the live-session URL in a separate browser or private window.
- [ ] Sign in as a viewer if authentication is required.
- [ ] Confirm the viewer receives a subscribe-only token.
- [ ] Confirm the viewer connects to the same LiveKit room.
- [ ] Confirm viewer audio and video render.
- [ ] Confirm the viewer cannot publish or take creator permissions.
- [ ] Test at least one reconnect after temporarily changing networks or refreshing the page.
- [ ] Confirm the Render logs contain no repeated token or room-service failures.

## 10. Verify room shutdown and webhook reconciliation

Use a staging room first when possible.

- [ ] End the creator session normally.
- [ ] Confirm LiveKit emits the configured room-finished webhook.
- [ ] Confirm Render receives `POST /api/livekit/webhook`.
- [ ] Confirm the webhook request is accepted only with a valid LiveKit signature.
- [ ] Confirm the webhook route receives the raw request body needed for signature verification.
- [ ] Confirm the matching `liveSession` and `liveBroadcast` records become `ended`.
- [ ] Confirm the existing `endedAt` value is preserved when one record was already ended.
- [ ] Confirm exactly one `broadcast_ended` event is recorded for one room-finished event.
- [ ] Send the same webhook again and confirm it is treated as a duplicate without creating a second event.
- [ ] Confirm an unknown room produces an unmatched result without modifying unrelated rows.
- [ ] Confirm the webhook response and Render logs do not expose secrets.

## 11. Verify failure handling

- [ ] Send a malformed webhook and confirm it is rejected.
- [ ] Send a webhook with an invalid authorization signature and confirm it is rejected.
- [ ] Temporarily make the database unavailable in a non-production environment and confirm the application reports an error rather than marking reconciliation as successful.
- [ ] Restore database access and confirm the service recovers without manual data repair.
- [ ] Check that failed reconciliation attempts do not leave only one of the session or broadcast rows updated.
- [ ] Check that failed event insertion does not leave the status updates committed.

Do not perform destructive failure tests against production.

## 12. Review logs and monitoring

- [ ] Check Render deploy logs for startup warnings and errors.
- [ ] Check Render runtime logs for database connection failures.
- [ ] Check Render runtime logs for LiveKit token, room, and webhook failures.
- [ ] Confirm health checks remain green for at least one normal session lifecycle.
- [ ] Confirm error monitoring receives server exceptions if Sentry or another monitor is configured.
- [ ] Confirm no logs contain `DATABASE_URL`, `MANUS_API_KEY`, `MANUS_JWT_SECRET`, `LIVEKIT_API_KEY`, or `LIVEKIT_API_SECRET`.

## 13. Record the verification result

Record these details with the deployment:

- Render service name:
- Render deployment ID:
- Git commit SHA:
- Environment checked: staging / production
- Database host and database name, excluding the password:
- Latest migration applied:
- Health endpoint result:
- LiveKit room creation result:
- Creator publishing result:
- Viewer playback result:
- Webhook signature result:
- Room-finished reconciliation result:
- Any failed checks and follow-up owner:

A deployment is ready for normal use when the health endpoint, migration verification, creator publishing, viewer playback, and room-finished reconciliation checks all pass.
