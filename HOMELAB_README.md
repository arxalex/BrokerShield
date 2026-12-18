# BrokerShield Home Lab

Self-hosted multi-account data broker removal service based on [`gary23w/f-ck_data_brokers`](https://github.com/gary23w/f-ck_data_brokers).

## Configuration Directory

All host configuration, database storage, and mail server state live in `~/.config/brokershield` (override with `BROKERSHIELD_CONFIG_DIR`):

- `~/.config/brokershield/.env` — stack environment variables (`POSTGRES_PASSWORD`, `FERNET_KEY`, ports)
- `~/.config/brokershield/postgres/` — PostgreSQL 16 data
- `~/.config/brokershield/mailserver/` — optional containerized `docker-mailserver` config, data, state, and logs

## Quick Start

```bash
mkdir -p ~/.config/brokershield
cp .env.homelab.example ~/.config/brokershield/.env
# Edit ~/.config/brokershield/.env and set POSTGRES_PASSWORD and FERNET_KEY

# External email provider OR existing host mail server
docker compose --env-file ~/.config/brokershield/.env up -d --build

# Bundled containerized mail server
docker compose --env-file ~/.config/brokershield/.env --profile mailserver up -d --build
```

Open `http://localhost:8080`.
