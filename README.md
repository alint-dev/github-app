# @alint-js/github-app

GitHub App service built with Hono and official `octokit` that runs `alint` on pull requests (including fork pull requests), provides GitHub OAuth sign-in and installation dashboard, and supports one-click GitHub App Manifest registration.

Hosted instance: [`alint.moeru.ai`](https://alint.moeru.ai) ([install `alint-ci` on GitHub](https://github.com/apps/alint-ci/installations/new)).

## Features

- **Official `octokit` `App` integration**: typed webhook verification and dispatch, automatic installation token caching, REST pagination, and built-in OAuth web flow (`app.oauth`).
- **One-click GitHub App Manifest setup (`/setup`)**: start the server without credentials, open `/setup`, click once to register the App on GitHub with the exact permissions and callbacks, and copy the generated `.env`.
- **GitHub OAuth & Dashboard (`/auth/login`, `/dashboard`, `/runs/:id`)**: encrypted `HttpOnly` cookie session (AES-256-GCM) with CSRF state check, listing the signed-in user's installations, repositories, and recent runs (also linked from Check Run `details_url`).
- **Safe fork PR execution**: shallow-clones the base branch into a temporary workspace, uses the base branch `alint.config.*`, overlays only changed regular JS and TS source files (blocking symlinks, submodules, `alint.config.*`, `.alint/*`, `.github/*`, and `node_modules/*`), warms up the model endpoint (`/models`), and publishes Check Runs + `<!-- alint-summary -->` comments.

## Routes

| Route | Purpose |
| --- | --- |
| `GET /` | Landing page with setup / sign-in / install links |
| `GET /healthz` | Health and configuration status JSON |
| `GET /setup` | One-click GitHub App Manifest registration form |
| `GET /setup/callback` | Converts Manifest code into `.env` credentials |
| `GET /auth/login` | Starts GitHub App OAuth web flow |
| `GET /auth/callback` | Completes OAuth flow and sets encrypted session cookie |
| `POST /auth/logout` | Clears session cookie |
| `GET /dashboard` | Lists user installations, repositories, and recent runs |
| `GET /runs/:id` | Detailed findings view for a run (`details_url` target) |
| `POST /webhooks/github` | Receives and verifies GitHub `pull_request` webhooks |

## Quick start (Manifest setup)

```bash
pnpm install
pnpm dev
```

Open `http://localhost:3000/setup` (or your public tunnel / `APP_BASE_URL`), click **Create GitHub App on GitHub**, copy the generated `.env` values along with `ALINT_PROVIDER_ENDPOINT` and `ALINT_API_KEY`, then restart the server.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `APP_BASE_URL` | Recommended | Request origin | Public base URL for OAuth callback, Manifest setup, and Check Run `details_url` |
| `GITHUB_APP_ID` | For webhooks | - | Numeric GitHub App ID |
| `GITHUB_APP_SLUG` | No | Resolved via `GET /app` | Fallback App slug used to render "Install on GitHub" links when `GET /app` cannot be reached |
| `GITHUB_CLIENT_ID` | For OAuth | - | GitHub App OAuth Client ID |
| `GITHUB_CLIENT_SECRET` | For OAuth | - | GitHub App OAuth Client Secret |
| `GITHUB_PRIVATE_KEY` | For webhooks | - | App private key (raw PEM, `\n`-escaped PEM, or base64-encoded PEM) |
| `GITHUB_WEBHOOK_SECRET` | For webhooks | - | Webhook HMAC-SHA256 secret |
| `SESSION_SECRET` | No | `GITHUB_WEBHOOK_SECRET` | Secret used to encrypt OAuth session cookies |
| `ALINT_PROVIDER_ENDPOINT` | Yes | - | OpenAI-compatible API base URL |
| `ALINT_API_KEY` | Yes | - | Bearer token for the model endpoint |
| `ALINT_PROVIDER_MODEL` | No | `qwen/qwen4-35b-a3b` | Model ID aliased as `default` |
| `ALINT_PROVIDER_CONFIG` | No | - | Full TOML override for `~/.config/alint/config.toml` |
| `ALINT_CHECK_NAME` | No | `alint` | Check Run name shown on pull requests |
| `ALINT_WORK_ROOT` | No | `<tmpdir>/alint-github-app` | Directory for temporary workspaces and `.alintcache` |
| `HOST` | No | `0.0.0.0` | HTTP bind host |
| `PORT` | No | `3000` | HTTP listen port |

## Docker

```bash
docker build -t alint-github-app .
docker run --rm -p 3000:3000 --env-file .env alint-github-app
```
