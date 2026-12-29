# Neatseo

Neatseo helps teams research search demand, prioritize topics, draft and review articles, and publish changes through GitHub. Each website has its own connections, publishing policy and provider keys. Google Search Console and Google Analytics reporting are optional.

[Product specification](docs/product-spec.md) · [Verification workflow](.github/workflows/ci.yml)

## Local setup

Use Node.js 24.24.0, Bun 1.3.3, Git and Docker with Compose. Use a PostgreSQL database with TLS. For Neon, use the direct owner connection for migrations and the pooled connections for the application.

```sh
bun install --frozen-lockfile
(cd tests/e2e && bunx playwright install --only-shell chromium)
docker compose up -d --wait redis
```

### Database

On a **new database**, set `DATABASE_URL_UNPOOLED` in your shell using the owner URL. Provision the application roles once. These commands create private files and require the paths to be unused.

```sh
bun packages/db/src/provision.ts apps/api/.env api
bun packages/db/src/provision.ts apps/worker/.env worker
bun run db:migrate
unset DATABASE_URL_UNPOOLED
```

For an existing installation, restore the ignored environment files from secure storage. Preserve the runtime roles, vault keys and authentication secret. Run pending migrations with the owner connection before starting services. Never run the integration test suite against a customer database.

### Authentication and connections

Add values from [the API environment example](apps/api/.env.example) and [the worker example](apps/worker/.env.example) to the corresponding files, retaining each generated database URL. For a new installation, run `openssl rand -base64 32` separately for the authentication secret and the provider vault key. Set the worker’s `CHECK_VAULT_KEY` to the same value as the API’s `PROVIDER_VAULT_KEY` so both services can read the same encrypted credentials.

Use `http://localhost:3100` for the local web origin. Register `/api/auth/callback/google` on that origin for Google sign-in. Google reporting uses a separate Google Cloud project with the callback `/api/integrations/google/callback`. Enable the Search Console, Analytics Admin and Analytics Data APIs there for reporting. Set the same Google reporting client ID and secret on the API and worker.

For publishing, configure a GitHub App with callback `/api/v1/github/callback` and setup URL `/api/v1/github/installed` on the web origin. Keep the GitHub credentials in the API service. Install the app only on selected repositories. For installation updates, configure the webhook at `/api/webhooks/github` with a matching webhook secret. Configure repository contents and pull request writes for publication and read access to metadata, deployments, checks and commit statuses. Review the repository and publishing mode before enabling automation.

### Start

```sh
bun run dev
```

Open [Neatseo](http://localhost:3100) and [Inngest](http://127.0.0.1:8288). The API listens on port 4000 and the worker on 4010. Redis on port 6385 caches previews. Inngest coordinates scheduled work and retries. Use signed Inngest requests outside local development.

Sign in, choose a website, and connect providers in Settings. Research, writing and other metered actions use the selected project's provider accounts.

## CLI and MCP

From the repository root, start with read access and select the intended project in the browser.

```sh
bun run neatseo login --url http://localhost:3100
bun run neatseo tools
bun run neatseo get_overview
bun run neatseo logout
```

For MCP, connect a client supporting streamable HTTP and OAuth to `http://localhost:3100/api/mcp`. Use Settings → Developer access to inspect or revoke grants. REST uses `/api/v1/agent`. Each client needs a grant for its resource and project.

## Verification

```sh
bunx turbo run lint check-types build test db:check
```

The [CI workflow](.github/workflows/ci.yml) provisions isolated PostgreSQL databases, starts Redis, installs Chromium and checks migrations, job recovery, integration flows and browser behavior. Use that workflow for the full suite. Keep real provider credentials outside test environments.
