# Private lab pilot — gated client instance

Runbook for a private, client-gated build of **Sion Machine Learning**. The public site at
This pilot is served at `ml.sion.net.ar`; the former `chiqui.sion.net.ar` hostname is retired.

## Live pilot (2026-12-11)

| Field | Value |
|---|---|
| Hostname | `ml.sion.net.ar` |
| Client label | `SION Academy` |
| Container | `chiqui_private_sion_academy` |
| Image | `sion/chiqui-web-private:sion-academy-63da74e3` |
| Access | HTTP basic auth, user `sion` (password rotated out of band) |

See `README.md` for the full deployment record, verification and rollback.

## Scope

- One static instance per client or cohort.
- HTTP basic auth at nginx; no app auth, no payments, no gradebook.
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
chmod 640 /opt/sion_factory/storage/chiqui/private/<slug>.htpasswd
```

If `htpasswd` is not installed:

```bash
docker run --rm -it httpd:2.4-alpine \
  htpasswd -B -c /opt/sion_factory/storage/chiqui/private/<slug>.htpasswd <user>
```

Do not commit the `.htpasswd` file. It lives outside the repository.

## 3. Build the private image

```bash
cd /opt/sion_factory/projects/MachineLearning/web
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
docker compose -f deploy/compose.private.yaml up -d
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
curl -sI https://<hostname>/                     # 401
curl -sI -u <user>:<pass> https://<hostname>/    # 200
curl -s https://<hostname>/healthz               # ok, no auth
curl -sI -u <user>:<pass> https://<hostname>/docs/ml-clase-01.pdf  # 200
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

- Rotate a password: run `htpasswd -B` again and restart the container.
- Remove a user: `htpasswd -D <file> <user>` and restart.
- Offboard: stop the container, remove the tunnel route and DNS record, delete the
  `.htpasswd` file and archive or delete the image.
- Ask the client to clear site data so the service worker cache is removed from shared
  devices.

## 8. Rollback

```bash
PRIVATE_IMAGE=<tag> PRIVATE_CONTAINER=chiqui_private_<slug> \
PRIVATE_HTPASSWD=<file> \
docker compose -f deploy/compose.private.yaml down
```

Remove the tunnel route if the pilot ends. The public deployment is unaffected.
