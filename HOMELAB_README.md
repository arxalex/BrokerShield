# BrokerShield Home Lab

Self-hosted multi-account data broker removal service built with **Angular 19**, **Hono (TypeScript / Node.js 22)**, and **PostgreSQL 16**. Repository: [`arxalex/BrokerShield`](https://github.com/arxalex/BrokerShield) · Docs / Landing: [`apps.arxalex.com/BrokerShield`](https://apps.arxalex.com/BrokerShield/) · Based on [`gary23w/f-ck_data_brokers`](https://github.com/gary23w/f-ck_data_brokers).

## Structure

- `frontend/` — Angular 19 SPA with lazy-loaded routes, separated `.ts` / `.html` / `.css` pages, nginx Docker image
- `backend/` — Hono TypeScript API server, PostgreSQL repository (`init.sql`), SMTP/IMAP transport, breach intelligence engine
- `mailserver/` — optional containerized `docker-mailserver` configuration

## Configuration Directory

All host configuration, database storage, and mail server state live in `~/.config/brokershield` (override with `BROKERSHIELD_CONFIG_DIR`):

- `~/.config/brokershield/.env` — stack environment variables (`POSTGRES_PASSWORD`, `ENCRYPTION_KEY`, ports)
- `~/.config/brokershield/postgres/` — PostgreSQL 16 data
- `~/.config/brokershield/mailserver/` — optional containerized `docker-mailserver` config, data, state, and logs

## Quick Start (Docker Compose)

```bash
mkdir -p ~/.config/brokershield
cp .env.homelab.example ~/.config/brokershield/.env
# Edit ~/.config/brokershield/.env and set POSTGRES_PASSWORD and ENCRYPTION_KEY

# External email provider OR existing host mail server
docker compose --env-file ~/.config/brokershield/.env up -d --build

# Bundled containerized mail server
docker compose --env-file ~/.config/brokershield/.env --profile mailserver up -d --build
```

Open `http://localhost:8080`.

## Local Preview (without Docker / Postgres)

```bash
npm install
npm --prefix frontend install
npm --prefix backend install
npm run build
npm run dev
```
