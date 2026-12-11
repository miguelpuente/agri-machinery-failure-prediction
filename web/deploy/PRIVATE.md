# Private lab pilot — gated client instance

Runbook for a private, client-gated build of **Sion Machine Learning**. This pilot is served
at `ml.sion.net.ar`; the former `chiqui.sion.net.ar` hostname is retired.

## Live pilot (2026-12-11)

| Field | Value |
|---|---|
| Hostname | `ml.sion.net.ar` |
| Client label | `SION Academy` |
| Containers | `chiqui_private_sion_academy` (static) + `chiqui_private_sion_academy_auth` (auth) |
| Image | `sion/chiqui-web-private:sion-academy-ab65b760`; auth `sion/chiqui-auth:ab65b760` |
| Access | Branded form login at `/login`; signed session cookie; user `sion` |

See `README.md` for the full deployment record, verification and rollback.

## Scope

- One static instance per client or cohort.
- Branded form login at `/login` with a signed session cookie (`auth_request` gate); no payments, no gradebook.
- Progress stays in `localStorage`; the client can export JSON.
- Access and invoicing are manual.
- No telemetry, no backend.
- This runbook does **not** authorize a deployment. Deploy only with explicit user approval.

## 1. Choose the client identity

| Field | Example | Notes |
|---|---|---|
| slug | `acme-ml` | lowercase, hyphens |
| hostname | `ml-acme.sion.net.ar` | proxied through the `apps-sion` tunnel |
| client label | `ACME` | shown in the private banner |

## 2. Create the credentials

```bash
mkdir -p /opt/sion_factory/storage/chiqui/private
htpasswd -B -c /opt/sion_factory/storage/chiqui/private/<slug>.htpasswd <user>
chmod 644 /opt/sion_factory/storage/chiqui/private/<slug>.htpasswd  # readable by the node user
```

If `htpasswd` is not installed:

```bash
docker run --rm -it httpd:2.4-alpine \
  htpasswd -B -c /opt/sion_factory/storage/chiqui/private/<slug>.htpasswd <user>
```

Do not commit the `.htpasswd` file. It lives outside the repository.

Create the cookie signing secret (mode 600, outside the repository):

```bash
python3 - <<'PY'
from pathlib import Path
import secrets
path = Path('/opt/sion_factory/storage/chiqui/private/<slug>.auth.env')
path.write_text(
    'AUTH_COOKIE_SECRET=' + secrets.token_hex(32) + '\n'
    'AUTH_CLIENT_LABEL=ACME\n'
    'AUTH_COOKIE_SECURE=true\n'
    'AUTH_SESSION_TTL_SECONDS=43200\n'
)
path.chmod(0o600)
PY
```

## 3. Build the private image

```bash
cd /opt/sion_factory/projects/MachineLearning/web
docker build -f auth/Dockerfile -t sion/chiqui-auth:<tag> auth
docker build -f deploy/Dockerfile.private \
  --build-arg VITE_LAB_CLIENT="ACME" \
  -t sion/chiqui-web-private:<slug>-$(date +%Y%m%d) .
```

`VITE_LAB_EDITION=private` is the default in `Dockerfile.private`. The build bakes the
banner text into the static bundle.

## 4. Deploy the container

```bash
cd /opt/sion_factory/projects/MachineLearning/web
PRIVATE_IMAGE=sion/chiqui-web-private:<slug>-<tag> \
PRIVATE_CONTAINER=chiqui_private_<slug> \
PRIVATE_HTPASSWD=/opt/sion_factory/storage/chiqui/private/<slug>.htpasswd \
PRIVATE_AUTH_IMAGE=sion/chiqui-auth:<tag> \
PRIVATE_AUTH_CONTAINER=chiqui_private_<slug>_auth \
PRIVATE_AUTH_ENV=/opt/sion_factory/storage/chiqui/private/<slug>.auth.env \
docker compose -p chiqui-private -f deploy/compose.private.yaml up -d --force-recreate
```

The container joins `sion_frontend`, mounts the PDF library read-only and exposes no host
port. Check the health status with `docker ps`.

## 5. Tunnel and DNS

1. Add the hostname to the `apps-sion` tunnel configuration:
   `<hostname>` → `http://chiqui_private_<slug>:80`.
2. Create a proxied DNS CNAME for `<hostname>` pointing at the tunnel target.
3. `ml.sion.net.ar` is the only hostname served for the lab; do not add a public route.

The exact tunnel config version and DNS target are recorded in `deploy/README.md`.

## 6. Verification

```bash
curl -sI https://<hostname>/                     # 302 /login
curl -s https://<hostname>/login                  # 200 branded form
curl -s -c /tmp/ml.jar -o /dev/null -w '%{http_code}\n' \
  -X POST -d 'username=<user>&password=<pass>&next=/' https://<hostname>/login  # 303
curl -s -b /tmp/ml.jar -o /dev/null -w '%{http_code}\n' https://<hostname>/     # 200
curl -s https://<hostname>/healthz               # ok, no auth
curl -s -b /tmp/ml.jar -o /dev/null -w '%{http_code}\n' https://<hostname>/docs/ml-clase-01.pdf  # 200
```

In the browser:

- The private banner is visible.
- Day 1 opens; progress persists after reload.
- Export/import JSON works.
- The certificate downloads.
- The credentials work from a fresh browser session.

The private instance sends `X-Robots-Tag: noindex, nofollow` and serves a `Disallow: /`
`robots.txt`.

## 7. Rotation and offboarding

- Rotate a password: run `htpasswd -B` again and restart the auth container.
- Remove a user: `htpasswd -D <file> <user>` and restart the auth container.
- Offboard: stop the container, remove the tunnel route and DNS record, delete the
  `.htpasswd` file and archive or delete the image.
- Ask the client to clear site data so the service worker cache is removed from shared
  devices.

## 8. Rollback

```bash
PRIVATE_IMAGE=<tag> PRIVATE_CONTAINER=chiqui_private_<slug> \
PRIVATE_HTPASSWD=<file> PRIVATE_AUTH_IMAGE=<auth-tag> \
PRIVATE_AUTH_CONTAINER=chiqui_private_<slug>_auth \
PRIVATE_AUTH_ENV=<auth-env-file> \
docker compose -p chiqui-private -f deploy/compose.private.yaml down
```

Remove the tunnel route if the pilot ends. The public deployment is unaffected.
