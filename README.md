# Job Application Tracker

[![TypeScript](https://img.shields.io/badge/TypeScript-blue?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883?style=flat-square&logo=vuedotjs&logoColor=white)](https://vuejs.org)
[![SQLite](https://img.shields.io/badge/SQLite-local--first-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://www.sqlite.org)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square)](LICENSE)

[Overview](#overview) • [Features](#features) • [Getting started](#getting-started) • [Run the app](#run-the-app) • [Automation](#optional-gmail-and-ai-automation) • [Testing](#testing) • [Troubleshooting](#troubleshooting)

A local-first career pipeline for tracking job applications, with optional Gmail scanning and LLM classification. Application data stays in SQLite on your machine; Gmail and AI providers are only used when you configure them.

> [!TIP]
> The tracker, profiles, reminders, analytics, and import/export work fully offline. Gmail and classifier settings in `.env` are optional.

## Overview

Job searches pile up across portals and inboxes. This app keeps every application on a five-stage pipeline (`Applied`, `Take-home`, `Interview`, `Offer`, `Rejected`) and can watch Gmail for recruiter mail so stages stay current.

The repo is a Bun/npm workspace:

```text
frontend/   Vue 3 SPA (Vite, TypeScript, Vue Router)
backend/    Express 5 API, SQLite, WebSocket handshake, Gmail and LLM automation
shared/     Domain types, stage constants, and contract tests
```

The Vue UI talks to the API over REST. Vite proxies `/api` to the backend in development. The backend also exposes a WebSocket handshake for daemon health; the UI itself loads and refreshes application data over HTTP.

```mermaid
flowchart LR
  UI[Vue 3 SPA] -->|REST /api| API[Express daemon]
  API --> DB[(SQLite jobs.db)]
  API --> Gmail[Gmail API]
  API --> LLM[Codex or NVIDIA NIM]
```

## Features

- **Pipeline views**: Sortable overview table, Kanban board with drag-and-drop, and a detail drawer for contacts, salary, location, work mode, notes, checklist items, and activity history.
- **Reminders**: Follow-up dates with in-app alerts and optional desktop notifications for due and overdue items.
- **Analytics**: Stage counts plus interview, offer, and rejection rates, with charts for the current pipeline.
- **Profiles and resumes**: Multiple candidate profiles; upload a PDF and extract name, title, email, phone, and bio locally with `pdf-parse`.
- **Import and export**: Download JSON or CSV snapshots; restore JSON with a `skip` or `overwrite` conflict policy.
- **Gmail automation**: OAuth-connected inbox polling (default every 10 minutes) with a heuristic prefilter for job-related mail.
- **AI classification**: NVIDIA NIM or ChatGPT Plus / Codex OAuth. Message text is pattern-redacted (emails, URLs, phones, and secrets with a recognized label such as `token` or `password`) before it is sent to a model. Redaction can miss sensitive text, such as unlabeled API keys.
- **Human review queue**: High-confidence decisions can create or reject applications automatically; uncertain mail waits for apply, ignore, or link.

## Getting started

### Prerequisites

- [Bun](https://bun.sh/) 1.1+ (recommended) or [Node.js](https://nodejs.org/) 20+
- [Git](https://git-scm.com/downloads)
- [Docker](https://www.docker.com/) and Docker Compose, only if you want the container setup

### Clone and install

```bash
git clone https://github.com/heartnet123/jobapp.git
cd jobapp
bun install
```

> [!NOTE]
> `npm install` also works. Native modules (`sqlite3`) need a working C++ toolchain on some platforms.

### Configure environment

```bash
cp .env.example .env
```

On PowerShell:

```powershell
Copy-Item .env.example .env
```

Without a `.env` file the API listens on port `3001`. The example file sets `PORT=1455` so Codex OAuth can use its allow-listed callback at `http://localhost:1455/auth/callback`. Keep `PORT`, `GOOGLE_OAUTH_REDIRECT_URI`, and `OPENAI_CODEX_REDIRECT_URI` on the same port.

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3001` (`1455` in `.env.example`) | Backend HTTP and WebSocket port |
| `JOBS_DB_PATH` | repo-root `jobs.db` | SQLite file path |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | — | Gmail read-only OAuth |
| `GOOGLE_OAUTH_REDIRECT_URI` | `http://localhost:<PORT>/api/gmail/oauth/callback` | Must match the Google Cloud client |
| `GMAIL_POLL_INTERVAL_MS` | `600000` | Inbox poll interval |
| `OPENAI_CODEX_CLIENT_ID` / `OPENAI_CODEX_REDIRECT_URI` | see `.env.example` | ChatGPT Plus / Codex OAuth |
| `NVIDIA_NIM_API_KEY` | — | NVIDIA NIM classifier key |
| `NVIDIA_NIM_MODEL` | `meta/llama-3.1-405b-instruct` | NIM model id |

## Run the app

Start the frontend and backend together:

```bash
bun run dev
```

- UI: [http://localhost:5173](http://localhost:5173)
- API health: `http://localhost:<PORT>/api/health` (`3001` unless `.env` overrides it)

Run each side on its own:

```bash
bun run dev:frontend
bun run dev:backend
```

Build the SPA:

```bash
bun run build
```

### Docker

```bash
docker compose up -d --build
```

- UI: [http://localhost:8080](http://localhost:8080)
- API health: [http://localhost:3001/api/health](http://localhost:3001/api/health)

The Compose file runs the API on port `3001` and stores SQLite in the `backend-data` volume. It does not pass Gmail or LLM credentials; add those environment variables if you want automation inside the containers.

The example OAuth redirects use host port `1455`, while Compose publishes the API on `3001`. For those redirects, map host `1455` to container `3001` (`1455:3001`), or set container-specific redirect URIs that match the published ports. Nginx on `8080` proxies `/api/` only, so Codex `/auth/callback` must hit the backend port directly.

Stop the stack with `docker compose down`.

## Optional: Gmail and AI automation

1. In [Google Cloud Console](https://console.cloud.google.com), enable the Gmail API, create a Web OAuth client, and add the redirect URI from `.env` (for example `http://localhost:1455/api/gmail/oauth/callback`). Copy the client ID and secret into `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in `.env`. The example file still has placeholder values.
2. Choose a classifier:
   - **Codex / ChatGPT Plus**: keep the Codex client id and redirect URI from `.env.example`, then connect from the Automation view. You can also import a local Codex CLI login.
   - **NVIDIA NIM**: create a key at [build.nvidia.com](https://build.nvidia.com/) and set `NVIDIA_NIM_API_KEY`.
3. Restart the backend after changing automation variables in `.env`. The process reads `.env` at startup.
4. Open **Automation**, connect Gmail, pick a provider, and run a scan. Background polling starts only when Gmail OAuth and at least one classifier are configured.

> [!IMPORTANT]
> Inbox polling needs both Gmail credentials and a classifier. The rest of the app does not.

Decisions at or above `0.85` confidence can auto-apply when the match is clear. Lower-confidence or ambiguous mail goes to the review queue. Categories below `0.5`, and mail classified as not job-related, are ignored.

## Testing

```bash
bun run test            # shared contract tests + backend suite
bun run test:contract
bun run test:backend
bun run lint            # oxlint
```

## Project layout

| Path | Role |
| :--- | :--- |
| `frontend/src/components/` | Overview, Pipeline, Analytics, Automation, Profile |
| `frontend/src/composables/` | Applications, filters, reminders, toasts |
| `backend/src/routes/` | Application CRUD, import/export, Gmail and Codex OAuth, scan queue |
| `backend/src/automation/` | Gmail client, redaction, classifiers, decision engine |
| `backend/src/domain/` | Validation, row mapping, CSV export |
| `shared/src/` | `JobApplication`, stages, automation contracts |

## Troubleshooting

**UI loads but API calls fail.** Confirm the backend is running and that Vite is proxying to the same port as `PORT`. Set `BACKEND_PORT` if the API is not on `3001` and `PORT` is not already in the environment.

**OAuth redirect mismatch.** Google and Codex both require the redirect URI to match exactly, including port. After changing `PORT`, update `.env` and the Google Cloud client.

**Gmail never polls.** Polling starts only when `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and a classifier (NIM key or Codex OAuth env) are set, and Gmail is connected in the UI.

**`sqlite3` install errors.** Install Python and a C++ compiler, then reinstall dependencies. Docker builds compile native modules in the image.

**Port already in use.** Change `PORT` in `.env` (and the matching OAuth redirect URIs) or stop the process that owns the port.
