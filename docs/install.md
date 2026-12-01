# Install, upgrade, back up

openJam runs as four containers: `web`, `api`, `worker` and `db` (Postgres 16).
You need Docker with the Compose plugin.

## Install

```sh
git clone https://github.com/i098/openJam.git
cd openJam
cp .env.example .env        # optional; every value has a default
docker compose up -d --build
docker compose ps           # wait until api shows "healthy"
```

The first build compiles the Rust binaries and takes several minutes.
Open `http://localhost:8080` (`OPENJAM_PORT`) and create an account. Each account gets its own workspace.
To stop new sign-ups after that, set `OPENJAM_ALLOW_SIGNUP=false` in `.env` and run `docker compose up -d`.

Check the stack:

```sh
curl -fsS http://localhost:8080/healthz        # {"ok":true}
curl -fsS http://127.0.0.1:8081/readyz         # {"database":"up","migrations":8,"ok":true}
```

The migration count grows with each release.
Migrations run when the `api` and `worker` start. You do not run them by hand.

### Run a second install on one host

Compose names the project after `name:` in `compose.yml` (`openjam`), so a second stack needs its own name, ports and database name. Change `OPENJAM_PORT` in `.env` and add the rest:

```sh
COMPOSE_PROJECT_NAME=openjam-two
OPENJAM_PORT=9080          # web
OPENJAM_API_PORT=9081      # API and /metrics
OPENJAM_DB_NAME=openjam_two
```

The database port is not published by default. To publish it, add a `compose.override.yml` beside `compose.yml`; Compose loads it by itself:

```yaml
services:
  db:
    ports: ["127.0.0.1:15490:5432"]
```

Each project owns volumes named after it, for example `openjam-two_pgdata` and `openjam-two_secrets`. Set both before the first start; see [Back up](#back-up).

## Configuration

Compose reads `.env` in the project directory. [.env.example](../.env.example) lists every variable.

| Variable | Default | Meaning |
|---|---|---|
| `POSTGRES_PASSWORD` | `openjam` | Password of the Postgres user. Applies only when the volume is first created; see [Change the database password](#change-the-database-password). |
| `OPENJAM_DB_NAME` | `openjam` | Database inside Postgres. Applies only when the volume is first created. |
| `OPENJAM_PORT` | `8080` | Host port of the web app. |
| `OPENJAM_API_PORT` | `8081` | Host port of the API, `/readyz` and `/metrics`. Bound to `127.0.0.1`. |
| `OPENJAM_PUBLIC_URL` | empty | Address people and agents use to reach openJam, for OAuth and agent-connect links. Empty: from the request headers. Set it on any install others can reach. |
| `OPENJAM_SCAN_CAP_PER_DAY` | empty | Empty: no scan limit. A number: the most scans a workspace may start per UTC day. Over the cap, `/v1` answers `429 cap_reached`. |
| `OPENJAM_COOKIE_SECURE` | `false` | Set `true` under HTTPS, so the browser sends the session cookie only on HTTPS. |
| `OPENJAM_ALLOW_SIGNUP` | `true` | `false` closes `/auth/signup`. |
| `OPENJAM_SESSION_DAYS` | `30` | Days a dashboard sign-in stays valid. |
| `RUST_LOG` | `info` | Log filter. Example: `openjam_api=debug,info`. |
| `OPENJAM_LOG_FORMAT` | `json` | API log format: `json` or `text`. |
| `OPENJAM_GITHUB_APP_ID` | empty | Id of your GitHub App. Empty turns publishing off. |
| `OPENJAM_GITHUB_APP_PRIVATE_KEY` | empty | The App's private key (PEM) with each newline written as `\n`. When you run the binaries by hand, a file works too: `OPENJAM_GITHUB_APP_PRIVATE_KEY_FILE`. |
| `OPENJAM_GITHUB_REPOS` | empty | Repositories that may be connected, as `owner/name` separated by commas. Empty allows every repository the App is installed on. Set it when more than one person signs up. |
| `OPENJAM_GITHUB_API_URL` | `https://api.github.com` | Set it for GitHub Enterprise Server. |
| `DATABASE_URL` | set by `compose.yml` | Postgres connection string. Required when you run the binaries by hand. |
| `OPENJAM_BIND` | `0.0.0.0:8080` | Listen address of the API inside its container. |
| `RUNNER_SHARED_SECRET` | empty | Secret between the worker and the optional Claude runner. The runner is off unless you start it with `--profile claude`. |
| `OPENJAM_CLAUDE_VERSION` | empty | Pinned Claude Code version that the runner image installs. The runner build stops when it is empty. |

An invalid value stops the service at start with a message that names the variable.
After you edit `.env`, run `docker compose up -d` to apply it.

### Publish to GitHub

openJam opens a pull request with each article. It never pushes to your base branch and never merges.

1. In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. Leave the webhook off. Set **Contents** and **Pull requests** to *Read and write*. Choose where it may be installed.
2. Generate a private key and note the App id. Put both in `.env` as shown above, then run `docker compose up -d`.
3. Install the App on the repository that holds your site.
4. Connect the repository in the dashboard, or with `PUT /v1/destinations/{id}/github`: owner, name, base branch, content folder and public route, for example `/blog/{slug}`. One repository belongs to one destination, and `OPENJAM_GITHUB_REPOS` limits which repositories any workspace may connect.
5. Publish an article. openJam opens the pull request, and the delivery goes `scheduled`, `in_review`, then `live` when you merge it. The worker polls the pull request; no webhook has to reach your install.

### Use a ChatGPT plan instead of an OpenAI API key

The chat and the scans can run on a ChatGPT plan. Sign in from the CLI:

```sh
openjam engines signin chatgpt
```

1. Open the printed address in a browser and sign in to ChatGPT.
2. The browser then goes to a `http://127.0.0.1:1455/auth/callback?...` address. That page may not load: copy the full address from the address bar.
3. Paste it into the CLI and press Enter. The sign-in must finish within 10 minutes.

`openjam engines list` shows the plan sign-in under **Plan sign-ins**. `openjam engines signout <id>` removes it. openJam stores the tokens encrypted and never shows them.

### HTTPS

The `web` container serves plain HTTP. Put a reverse proxy (Caddy, nginx, Traefik) in front of
`OPENJAM_PORT`, terminate TLS there, and set `OPENJAM_COOKIE_SECURE=true`. Also set
`OPENJAM_PUBLIC_URL` to the public address, so OAuth and agent-connect links point at it.

## Health, logs and metrics

The API listens on `127.0.0.1:8081` on the host (`OPENJAM_API_PORT`), and on `api:8080` inside the Compose network.
The `web` container proxies only `/healthz`; use the API port for the other two.

| Endpoint | Use it for | Answer |
|---|---|---|
| `GET /healthz` | Liveness. The process runs. It does not touch the database. | `200 {"ok":true}` |
| `GET /readyz` | Readiness. The database answers and every migration succeeded. | `200`, or `503` with `"database":"down"` or `failed_migrations`. |
| `GET /metrics` | Prometheus scrape. | Text format, below. |

`/metrics` has no authentication. Keep the API port bound to `127.0.0.1` or behind your firewall.

| Metric | Type | Meaning |
|---|---|---|
| `openjam_build_info{version}` | gauge | API version. Always 1. |
| `openjam_http_requests_total{class}` | counter | Requests by status class (`2xx`, `4xx`, ...) since the API started. |
| `openjam_http_request_duration_seconds_sum` / `_count` | summary | Total handling time and request count. |
| `openjam_db_up` | gauge | 1 when the last database query worked. |
| `openjam_jobs{status}` | gauge | Jobs in `queued`, `running`, `done` and `dead`. A rising `dead` means jobs fail all retries. |

Prometheus scrape config:

```yaml
scrape_configs:
  - job_name: openjam
    static_configs:
      - targets: ["127.0.0.1:8081"]
```

The API writes one JSON object per line to stdout:

```sh
docker compose logs -f api
```

Every request logs one line with its method, path, status and latency. Set `OPENJAM_LOG_FORMAT=text` for readable lines.

## Upgrade

```sh
docker compose exec -T db pg_dump -U openjam -Fc openjam > openjam-before-upgrade.dump   # back up first
git pull
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8081/readyz
```

New migrations apply when the new `api` starts. Migrations only move forward; to go back to an
older version, restore the backup that you made before the upgrade (see below).

## Back up

Two volumes carry state:

| Volume | Holds |
|---|---|
| `openjam_pgdata` | All database data. |
| `openjam_secrets` | The key that seals engine API keys and sign-ins. A restored database cannot open them without this key. |

The `pg_dump` file is the supported database backup: it is consistent while the stack runs.
The database is `openjam` unless you set `OPENJAM_DB_NAME`.

```sh
docker compose exec -T db pg_dump -U openjam -Fc openjam > "openjam-$(date +%F).dump"
```

Back up the key too. It changes only when the volume is first created:

```sh
docker run --rm -v openjam_secrets:/data -v "$PWD":/backup alpine tar czf /backup/openjam-secrets.tar.gz -C /data .
```

Volume names carry the Compose project name; prefix both when it is not `openjam`.
Run these from cron for a daily backup, and copy the files off the host. Keep `.env` with them.

Raw volume copy (stop the stack first, so the files are consistent):

```sh
docker compose stop api worker db
docker run --rm -v openjam_pgdata:/data -v "$PWD":/backup alpine tar czf /backup/pgdata.tar.gz -C /data .
docker compose start db api worker
```

## Restore

Restore into the same stack, or into a fresh install made with the steps above.

```sh
docker compose up -d db
docker compose stop api worker web
docker compose exec -T db psql -U openjam -d postgres -c "DROP DATABASE IF EXISTS openjam WITH (FORCE)" -c "CREATE DATABASE openjam OWNER openjam"
docker compose exec -T db pg_restore -U openjam -d openjam --no-owner < openjam-2026-01-01.dump
docker compose up -d
curl -fsS http://127.0.0.1:8081/readyz
```

`openjam` is the database name; use `OPENJAM_DB_NAME` in all four commands when you set one.
Restore the key volume too when engine keys or sign-ins must keep working:

```sh
docker run --rm -v openjam_secrets:/data -v "$PWD":/backup alpine sh -c "rm -rf /data/* && tar xzf /backup/openjam-secrets.tar.gz -C /data"
```

To restore the raw volume copy instead, stop the stack, then run
`docker run --rm -v openjam_pgdata:/data -v "$PWD":/backup alpine sh -c "rm -rf /data/* && tar xzf /backup/pgdata.tar.gz -C /data"`
and start the stack.

## Change the database password

Postgres reads `POSTGRES_PASSWORD` only when it creates the volume. To change it later
(use `OPENJAM_DB_NAME` for `-d` when you set one):

```sh
docker compose exec -T db psql -U openjam -d openjam -c "ALTER USER openjam PASSWORD 'new-password'"
# put POSTGRES_PASSWORD=new-password in .env, then:
docker compose up -d
```

## Remove

`docker compose down` stops the stack and keeps the data.
`docker compose down -v` also deletes the `pgdata` and `secrets` volumes. This cannot be undone; back up first.

## Troubleshooting

| Symptom | Check |
|---|---|
| `api` stays `starting` | `docker compose logs api`. A wrong `DATABASE_URL` or password shows here. |
| `/readyz` answers 503 | `"database":"down"`: check `docker compose ps db`. `failed_migrations`: read the `api` log, fix, restore the last backup if needed. |
| Sign-in works but the next page asks for sign-in | You use HTTPS with `OPENJAM_COOKIE_SECURE=false`, or HTTP with `true`. |
| Port 8080 is busy | Set `OPENJAM_PORT` in `.env`. |
| Port 8081 is busy | Set `OPENJAM_API_PORT` in `.env`. |
| `429 cap_reached` | `OPENJAM_SCAN_CAP_PER_DAY` is set. Raise it, or empty it for no cap. |
