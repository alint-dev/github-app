# @alint-js/github-app

GitHub App service that runs `alint` on pull requests (including fork pull requests) and publishes Check Runs and summary comments.

## How it works

1. Receives `pull_request` webhooks (`opened`, `synchronize`, `reopened`) at `POST /webhooks/github` and verifies `X-Hub-Signature-256`.
2. Returns `202 Accepted` immediately and runs the review in the background (canceling any older in-flight run for the same pull request).
3. Authenticates as the GitHub App installation, creates an `in_progress` Check Run, and shallow-clones the pull request base branch into an isolated temporary directory.
4. Overlays only changed regular JS and TS source files from `refs/pull/<number>/head` (skipping symlinks, submodules, `alint.config.*`, `.alint/*`, `.github/*`, and `node_modules/*`).
5. Warms up the OpenAI-compatible model endpoint (`/models`), runs `alint --format json` using the base branch `alint.config.*`, filters findings to changed lines, and updates the Check Run and summary comment.

## GitHub App configuration

Create a GitHub App with these settings:

- **Webhook URL**: `https://<your-host>/webhooks/github`
- **Webhook secret**: set to `GITHUB_WEBHOOK_SECRET`
- **Permissions**:
  - `Checks`: Read and write
  - `Contents`: Read-only
  - `Pull requests`: Read and write
- **Subscribe to events**:
  - `Pull request`

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GITHUB_APP_ID` | Yes | - | Numeric GitHub App ID |
| `GITHUB_PRIVATE_KEY` | Yes | - | GitHub App private key (raw PEM, `\n`-escaped PEM, or base64-encoded PEM) |
| `GITHUB_WEBHOOK_SECRET` | Yes | - | Webhook HMAC-SHA256 secret |
| `ALINT_PROVIDER_ENDPOINT` | Yes | - | OpenAI-compatible API base URL |
| `ALINT_API_KEY` | Yes | - | Bearer token for the model endpoint |
| `ALINT_PROVIDER_MODEL` | No | `qwen/qwen4-35b-a3b` | Model ID aliased as `default` |
| `ALINT_PROVIDER_CONFIG` | No | - | Full TOML override for `~/.config/alint/config.toml` |
| `ALINT_CHECK_NAME` | No | `alint` | Check Run name shown on pull requests |
| `ALINT_WORK_ROOT` | No | `<tmpdir>/alint-github-app` | Directory for temporary workspaces and `.alintcache` |
| `HOST` | No | `0.0.0.0` | HTTP bind host |
| `PORT` | No | `3000` | HTTP listen port |

## Local development

```bash
pnpm install
cp .env.example .env
pnpm dev
```

Health check:

```bash
curl http://localhost:3000/healthz
```

## Docker

```bash
docker build -t alint-github-app .
docker run --rm -p 3000:3000 --env-file .env alint-github-app
```
