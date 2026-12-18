# Correm-Books

CORREM BOOKS, the accounting app of Correm Suite. `backend/` holds the API and the background worker,
`frontend/` the web app. Each folder has its own README and dependencies.

## Run it locally

Needs Node 24, PostgreSQL and Redis (Memurai on Windows), `backend/.env` filled in (see
`backend/README.md`), `npm install` done in `backend/` and in `frontend/`, and the database migrations
applied (`npm run migrate -- up` in `backend/`).

From this folder:

```bash
npm run dev
```

It starts PostgreSQL and Redis if they are not running (the project-local setup in `.local/`), then the
API, the background worker and the web app, waits until each is ready and prints:

```text
  CORREM BOOKS is running (local development)
  Open the app  http://localhost:5180  (sign in as a development user)
  API           http://127.0.0.1:4100  health: ok
  Web -> API    connected
  Worker        running
```

- The API and worker restart when backend code changes; pages update as you edit frontend code.
- One log, each line labelled `[api]`, `[worker]` or `[web]`; database and Redis addresses and
  passwords are masked.
- Ctrl+C stops the app. PostgreSQL and Redis keep running.
- It never applies database migrations. If the API reports them pending, review them with
  `npm run migrate -- status` in `backend/` and apply them with `npm run migrate -- up`.
- It refuses to run with `NODE_ENV=production`; it is for development machines only.

| Command | What it does |
|---|---|
| `npm run dev` | Start everything (web app on port 5180) |
| `npm run dev -- --web-port 5190` | Use another port for the web app (`--api-port` for the API) |
| `npm run dev -- --no-worker` | Start without the background worker |
| `npm run dev:stop` | Stop an app left running by an earlier `npm run dev`, for example after its terminal was closed |
| `npm run dev:stop -- --services` | Also stop the project's PostgreSQL (`.local/pgdata`) and Redis |

Browser tests against the running app: `cd frontend` then `E2E_BASE_URL=http://localhost:5180 npm run test:e2e`.
