# Deploy SION · `ml.sion.net.ar` (private pilot)

Runbook for the private, basic-auth edition of **Sion Machine Learning** on `sion-oracle`.
**Deployed on 2026-12-11** with explicit user authorization. The former public hostname
`chiqui.sion.net.ar` is retired; its DNS record was removed and its container stopped.

## Current deployment (2026-12-11)

| Field | Value |
|---|---|
| URL | <https://ml.sion.net.ar/> |
| Container | `chiqui_private_sion_academy` (healthy) on `sion_frontend` |
| Image | `sion/chiqui-web-private:sion-academy-63da74e3` |
| Code | `main` @ `63da74e` (hostname rename; private edition from `6679c43`) |
| Client label | `SION Academy` (private banner) |
| Access | HTTP basic auth, user `sion`; rotate the password out of band |
| htpasswd | `/opt/sion_factory/storage/chiqui/private/sion-academy.htpasswd` (root:root 644, bcrypt) |
| Tunnel | `apps-sion` (`9f619bf9-bd07-46bb-882c-51c6288c60df`), config version 49, `ml.sion.net.ar` → `http://chiqui_private_sion_academy:80` |
| DNS | proxied `CNAME ml` → `9f619bf9-bd07-46bb-882c-51c6288c60df.cfargotunnel.com` |
| Monitor | **pending**: add `https://ml.sion.net.ar/healthz` (HTTP 200, body `ok`) in Uptime Kuma |
| Material | 18 PDFs on `/opt/sion_factory/storage/chiqui/docs`, mounted read-only at `/usr/share/nginx/html/docs` |

Verified after deploy: `/` returns 401 without credentials and 200 with them, `/healthz`
returns `ok` without auth, `/docs/ml-clase-01.pdf` returns `application/pdf`, the banner
shows `SION Academy`, and the response carries `X-Robots-Tag: noindex, nofollow`.

The previous public deployment (`chiqui_web`, image `sion/chiqui-web:ba9f355`) is kept as a
stopped container for rollback. Its DNS record was deleted. Do not restart it unless the
owner explicitly asks to restore the public site.

## Architecture

```text
Internet
  └─ Cloudflare (TLS, CDN)
       └─ Tunnel apps-sion
            └─ ml.sion.net.ar → http://chiqui_private_sion_academy:80
                 └─ nginx (static dist/, basic auth, docs volume)
```

- Container: `chiqui_private_sion_academy`, image built from `web/deploy/Dockerfile.private`.
- Network: existing `sion_frontend` (external; never create a new network).
- No PostgreSQL, Redis, qcluster, migrations, collectstatic, or backups: the site is a
  reproducible static build.
- Composes are isolated: the private stack uses `-p chiqui-private`; the retired public
  stack used `-p deploy`.
- No Sentry/GlitchTip in the private image: `Dockerfile.private` does not accept
  `VITE_SENTRY_DSN`, so the SDK is a no-op. The old public DSN at `chiqui.sion.net.ar` is
  retired with the hostname.

## Material PDFs (109 MB)

The 18 PDFs are **not in Git**. They live on the host and are mounted read-only into the
container:

```text
/opt/sion_factory/storage/chiqui/docs  →  /usr/share/nginx/html/docs
```

Slugs:

- `ml-clase-01.pdf` … `ml-clase-16.pdf`
- `plan-de-estudios.pdf`
- `preentrega.pdf`

Sync from a checkout that has the original `docs/*.pdf` files (for example, the dev
machine):

```bash
python3 - <<'PY'
from pathlib import Path
import shutil
src = Path('docs')
dst = Path('/tmp/chiqui-docs')
dst.mkdir(exist_ok=True)
mapping = {f'ML CLASE _ {i:02d}.pdf': f'ml-clase-{i:02d}.pdf' for i in range(1, 17)}
mapping['Talento Tech -Machine learning.pdf'] = 'plan-de-estudios.pdf'
mapping['Preentrega(BORRADOR).pdf'] = 'preentrega.pdf'
for source, target in mapping.items():
    shutil.copyfile(src / source, dst / target)
PY
rsync -az /tmp/chiqui-docs/ sion-oracle:/opt/sion_factory/storage/chiqui/docs/
```

The compose file mounts the directory read-only; nginx serves `/docs/` with a 7-day cache
and the inherited security headers. A fresh server needs this sync before the material
links work. The Markdown transcriptions stay in GitHub and are linked from the site.

## Prerequisites

- Explicit authorization for this deploy.
- `ssh sion-oracle` working (Cloudflare Access).
- Docker + compose on `sion-oracle` (already present).
- Cloudflare dashboard/API access to the `apps-sion` tunnel and DNS for `sion.net.ar`.
- Uptime Kuma admin access for the monitor.
- The repository is public; no secrets are needed in the image or compose file.

## Build (private edition)

On `sion-oracle`, from a clean checkout of this repository:

```bash
cd /opt/sion_factory/projects/chiqui-ml
git pull --ff-only origin main
cd web
TAG="$(git rev-parse --short=8 HEAD)"
docker build -f deploy/Dockerfile.private \
  --build-arg VITE_LAB_CLIENT="SION Academy" \
  -t "sion/chiqui-web-private:sion-academy-${TAG}" .
```

`VITE_LAB_EDITION=private` is the default in `Dockerfile.private`; the banner text is baked
into the static bundle.

## Deploy (private edition)

```bash
cd /opt/sion_factory/projects/chiqui-ml
PRIVATE_IMAGE="sion/chiqui-web-private:sion-academy-${TAG}" \
PRIVATE_CONTAINER="chiqui_private_sion_academy" \
PRIVATE_HTPASSWD="/opt/sion_factory/storage/chiqui/private/sion-academy.htpasswd" \
  docker compose -p chiqui-private -f web/deploy/compose.private.yaml up -d

docker ps --filter name=chiqui_private_sion_academy
docker inspect --format '{{.State.Health.Status}}' chiqui_private_sion_academy
```

Do **not** run `docker compose down`, `docker stop`, or `docker run` manually. Do not create
networks. The compose project uses the existing `sion_frontend` network.

## Credentials

Create or rotate the `.htpasswd` outside the repository:

```bash
mkdir -p /opt/sion_factory/storage/chiqui/private
printf 'new-password\n' | docker run --rm -i \
  -v /opt/sion_factory/storage/chiqui/private:/out \
  httpd:2.4-alpine htpasswd -B -c -i /out/sion-academy.htpasswd sion
chmod 644 /opt/sion_factory/storage/chiqui/private/sion-academy.htpasswd
```

Restart the container after rotating. The file is a bcrypt hash, not plaintext.

## Cloudflare ingress + DNS

In the `apps-sion` tunnel configuration (dashboard or API), add:

| Field | Value |
|---|---|
| Hostname | `ml.sion.net.ar` |
| Service | `http://chiqui_private_sion_academy:80` |
| Access | none (public hostname; the app enforces basic auth) |

Create the proxied DNS record `CNAME ml -> 9f619bf9-bd07-46bb-882c-51c6288c60df.cfargotunnel.com`
(or let the dashboard create it). Do not add a public route for the lab; `ml.sion.net.ar`
is the only hostname.

## Monitoring

Add an Uptime Kuma HTTP(s) monitor:

- URL: `https://ml.sion.net.ar/healthz`
- Interval: 60 s
- Expected: HTTP 200, body `ok`
- Notifications: the existing SION channel

## Verification

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://ml.sion.net.ar/                 # 401
curl -sS -o /dev/null -w '%{http_code}\n' -u sion:<password> https://ml.sion.net.ar/  # 200
curl -sS https://ml.sion.net.ar/healthz                                            # ok
curl -sSI -u sion:<password> https://ml.sion.net.ar/ | grep -i 'x-robots'           # noindex, nofollow
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' \
  -u sion:<password> https://ml.sion.net.ar/docs/ml-clase-01.pdf                    # 200 application/pdf
```

In the browser:

- The private banner `Edición privada · SION Academy · Piloto` is visible.
- Day 1 opens; progress persists after reload.
- Export/import JSON works.
- The certificate downloads.
- `chiqui.sion.net.ar` no longer resolves.

## Rotation and offboarding

- Rotate a password: recreate the `.htpasswd` and restart the container.
- Remove a user: `htpasswd -D <file> <user>` and restart the container.
- Offboard: stop the container, remove the tunnel hostname and DNS record, delete the
  `.htpasswd` file and archive or delete the image.
- Ask the client to clear site data so the service worker cache is removed from shared
  devices.

## Rollback

Private stack:

```bash
PRIVATE_IMAGE="sion/chiqui-web-private:<previous-tag>" \
PRIVATE_CONTAINER="chiqui_private_sion_academy" \
PRIVATE_HTPASSWD="/opt/sion_factory/storage/chiqui/private/sion-academy.htpasswd" \
  docker compose -p chiqui-private -f web/deploy/compose.private.yaml up -d --force-recreate
```

Restoring the retired public site is a separate owner decision: recreate the DNS record,
add the tunnel route back to `chiqui_web`, and start the stopped container.

## Optional fallback

The root `netlify.toml` remains as an optional static fallback. It is **not** the SION
deployment path and does not apply headers on `sion-oracle`; nginx owns the SION headers.
