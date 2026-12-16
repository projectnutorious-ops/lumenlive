# Lumen Live

Lumen Live is a React, Express, tRPC, and Drizzle application for creator live sessions, viewer access, tipping, token balances, and PayID payment review. Its live-stream provider boundary is implemented with LiveKit and keeps provider credentials on the server.

## Features

- Authenticated creator live-session lifecycle.
- Durable session, broadcast, and append-only event records.
- LiveKit room provisioning and idempotent shutdown.
- Publisher and viewer token generation with room-scoped permissions.
- Token balances, tipping, and manual PayID purchase review.
- Server-side secrets with a browser-safe public runtime configuration.
- Unit and HTTP integration tests for the LiveKit adapter.

## Requirements

- Node.js 22 or newer.
- pnpm 10.18.0.
- A MySQL-compatible database for the full application.
- Manus authentication and runtime configuration for a deployed environment.
- LiveKit credentials for provider-backed streaming.

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
pnpm dev
```

The development server uses port `3000` by default. Set `PORT` to use another port.

## Environment configuration

Keep private values in the server environment or a secret manager. Do not prefix server secrets with `VITE_` and do not commit `.env` files.

| Variable              | Purpose                                         |
| --------------------- | ----------------------------------------------- |
| `DATABASE_URL`        | MySQL-compatible database connection.           |
| `MANUS_PROJECT_ID`    | Manus project identifier.                       |
| `MANUS_JWT_SECRET`    | Server-side session cookie secret.              |
| `MANUS_OAUTH_API_URL` | Manus OAuth service URL.                        |
| `MANUS_API_URL`       | Manus API URL when server helpers use it.       |
| `MANUS_API_KEY`       | Server-side Manus API credential when required. |
| `OWNER_OPEN_ID`       | Optional owner identity hint.                   |
| `LIVEKIT_URL`         | LiveKit connection URL, normally `wss://...`.   |
| `LIVEKIT_API_KEY`     | LiveKit server API key.                         |
| `LIVEKIT_API_SECRET`  | LiveKit server API secret.                      |
| `PORT`                | HTTP server port; defaults to `3000`.           |

LiveKit is disabled when any of its three variables is missing. The application can still start, but provider-dependent session preparation returns a configuration error.

## Scripts

| Command           | Description                                       |
| ----------------- | ------------------------------------------------- |
| `pnpm dev`        | Start the development server with file watching.  |
| `pnpm check`      | Run TypeScript validation without emitting files. |
| `pnpm test`       | Run the Vitest suite.                             |
| `pnpm build`      | Build the browser application and bundled server. |
| `pnpm start`      | Start the production server from `dist`.          |
| `pnpm db:migrate` | Apply checked-in Drizzle migrations.              |
| `pnpm db:push`    | Generate and apply database changes.              |

## LiveKit integration

The provider contract is in [`server/live/provider.ts`](server/live/provider.ts). The concrete adapter is in [`server/live/livekitProvider.ts`](server/live/livekitProvider.ts). It:

1. Lists a requested room before creating it.
2. Creates rooms with bounded empty and departure timeouts.
3. Stores session, title, category, and provider metadata in the room.
4. Mints publisher and subscribe-only viewer tokens.
5. Deletes rooms idempotently when a session ends.

Read the [LiveStreamProvider and LiveKit integration guide](docs/live-stream-provider-livekit-guide.md) for API signatures, token claims, room-service requests, application lifecycle, browser handoff, and production checks.

The current application exposes authenticated tRPC procedures for session creation, broadcast preparation, marking a session live, and ending a session. Token-minting procedures should remain authenticated server endpoints before browser clients connect to a LiveKit room.

## Testing LiveKit without external credentials

The integration suite starts an ephemeral local HTTP server that implements the LiveKit Room Service methods used by the adapter. It verifies the real SDK transport, bearer authorization, URL normalization, room reuse, metadata updates, token claims, and idempotent shutdown.

```bash
pnpm exec vitest run server/live.provider.test.ts server/live.provider.integration.test.ts
```

The test suite does not require a LiveKit account or production credentials.

## Docker

Build and run the production image after supplying the required runtime environment:

```bash
docker build -t lumenlive .
docker run --rm -p 3000:3000 --env-file .env.production lumenlive
```

The image runs the bundled server with `NODE_ENV=production` and listens on port `3000`.
The `/healthz` endpoint returns a cache-disabled JSON success response for container and platform health checks.

## GitHub Actions

The [`CI and deploy` workflow](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. It installs with the locked pnpm version, type-checks, runs tests, and builds the application.

The workflow also contains an optional production deployment job after a successful push to `main`. Add a `DEPLOY_HOOK_URL` secret to the repository or its `production` environment to enable it. The hook must accept a `POST` request with the commit SHA and repository name in a JSON body. Without the secret, the job records that deployment was skipped.

The [`Staging preview` workflow](.github/workflows/staging-preview.yml) runs the same checks for pull requests targeting `staging` and pushes to `staging`. A successful push to `staging` calls `PREVIEW_DEPLOY_HOOK_URL` in the `staging-preview` environment. Configure that secret with a preview deployment provider that accepts the commit SHA, repository, branch, and `preview: true` in its JSON payload. Without the secret, validation still runs and the preview step is recorded as skipped.

The `staging` branch is intended for integration testing and preview deployments. Pull requests should target `staging` first, then promote the reviewed commit to `main` through a second pull request.

## Contributing

Create a branch from `main`, make a focused change, and open a pull request. Pull requests should include tests for behavior changes and should pass `pnpm check`, `pnpm test`, and `pnpm build`.

Do not commit credentials, participant tokens, database dumps, or private customer data. Keep LiveKit API keys and secrets server-side.

## License

Lumen Live is released under the [MIT License](LICENSE).
