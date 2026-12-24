# Lander server

## Running the image

The server is published as `ghcr.io/logankuzyk/lander-ntp-server` for `linux/amd64`:

| Tag           | Built from                                 |
| ------------- | ------------------------------------------ |
| `latest`      | `main`                                     |
| `phase-4`     | `phase/4-accounts-and-sync`                |
| `sha-<short>` | Each build of either branch, by its commit |

[compose.example.yaml](compose.example.yaml) runs it behind the edge proxy on the external
`website-net` network. It publishes no port: point the proxy at `lander-server:3000`. The database
and the local dumps are on the `data` volume, at `/data`. To build it yourself, run
`docker build --file server/Dockerfile --tag lander-server .` at the repository root, then
`server/ops/smoke-test.sh lander-server` to check it.

### Environment

Put these in `.env` beside the compose file. [.env.example](.env.example) lists every name, with
development values, so do not copy it as it is.

- Required: `AUTH_SECRET` (at least 32 characters), `RESEND_API_KEY`, `MAIL_FROM` and
  `MAIL_REPLY_TO`.
- Optional: `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (all four
  together; without them the dumps are only on the same volume as the database), `HEARTBEAT_URL`,
  `TRUSTED_EXTENSION_IDS`, `TRUST_PROXY_HEADER` (a client address header that the edge proxy
  always overwrites), and `REVIEWER_EMAIL` with `REVIEWER_CODE`.
- Set by the image and the compose file, over anything in `.env`: `NODE_ENV`, `PORT`,
  `DATABASE_PATH` and `OBJECT_STORE_DIR`.

### Deploy

Once, in the service's directory on the host, with `compose.example.yaml` copied there as
`compose.yaml` and `.env` written:

```bash
docker compose pull
docker compose up -d
docker compose ps # the server turns healthy within a minute
```

While the package is private, `docker login ghcr.io` first, with a token that has `read:packages`.
Until phase 4 reaches `main` there is no `latest`, so end the `image:` line with `:phase-4`.

### Update

```bash
docker compose pull
docker compose up -d
```

### Roll back

End the `image:` line in `compose.yaml` with the tag of the last good build, such as
`ghcr.io/logankuzyk/lander-ntp-server:sha-1a2b3c4`, then run `docker compose up -d`. This changes
the server only, not the database. Remove the tag to follow `latest` again.

## Nightly database dumps

The server writes a compressed SQLite snapshot nightly at 03:17 UTC. It also makes a dump at
startup when the newest available dump is more than 24 hours old. Dumps older than 30 days are
removed. Set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` together
to store dumps in Cloudflare R2. Without those values, the server uses `OBJECT_STORE_DIR`, which
defaults to `data/objects` for local runs. Set `HEARTBEAT_URL` to ping an external monitor after a
successful dump.

## Restore a database

The commands below are for the compose setup. In a checkout, stop the server and run
`npm run restore` in `server/` with the same arguments.

1. Stop the server so no process has the database open: `docker compose stop server`.
2. Keep a copy of the current database if you may need to return to it: `lander.sqlite`, with
   `lander.sqlite-wal` and `lander.sqlite-shm` if they are there.
3. Restore to a new file on the volume and check it:

   ```bash
   docker compose run --rm server npm run restore -- latest --to /data/restored.sqlite
   ```

   Replace `latest` with a full object key such as `dumps/lander-20260131T031700Z.db.gz` to select
   a particular dump. The restore verifies SQLite integrity and removes every user recorded in
   `deleted-ids.json` before writing the destination.

4. To replace the live database, pass its exact path and add `--replace`. If the server did not
   stop cleanly, move `lander.sqlite-wal` and `lander.sqlite-shm` away first, or SQLite would apply
   the old log to the restored database.

   ```bash
   docker compose run --rm server npm run restore -- latest --to /data/lander.sqlite --replace
   ```

5. Start the server with `docker compose up -d` and check that `docker compose ps` shows it
   healthy, which means `/health` answers.

The separate `deleted-ids.json` object is kept outside the database so deletion records survive
restoring an older dump. Entries contain only a random user id and its deletion time and are
pruned after 30 days.

## Account requests

Run account tools inside the server container with the account email:

```bash
docker compose exec server npm run export-account -- person@example.com
docker compose exec server npm run delete-account -- person@example.com
```

The export prints the account's synced settings and reduced device list. It does not include IP
addresses or authentication tokens. Add `--silent` after `npm run` to save only the export to a
file. Deletion removes the account and publishes its id to `deleted-ids.json` for restored backups.
