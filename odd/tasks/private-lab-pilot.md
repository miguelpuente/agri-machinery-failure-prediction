# Private lab pilot — gated client instance

> **Feature task (ODD)** — created 2026-11-23.
> **Locator**: `odd/tasks/private-lab-pilot.md`
> **Branch**: `main`.
> **Delivery strategy**: work-unit commits.
> **Test runners**: `npm run test`, `npm run build`, `npm run lint`; private-build bundle check.

## Objective

Add a private, client-gated edition of the Sion Machine Learning lab for corporate/institutional pilots: a static build with a private banner, an auth gate, a separate compose service, and a provisioning runbook. The initial scope kept the public lab at `chiqui.sion.net.ar` unchanged; the user later authorized replacing that hostname with `ml.sion.net.ar` (L6). No deployment without explicit authorization.

## Specs

- **S1 — Edition flag**: `VITE_LAB_EDITION=private` and `VITE_LAB_CLIENT` are read at build time. `deploy/Dockerfile.private` bakes them; the public `Dockerfile` is unchanged.
- **S2 — Banner**: the private build shows `Edición privada · <client> · Piloto` above the header; the public build shows nothing.
- **S3 — Auth**: `deploy/nginx.private.conf` enforces HTTP basic auth on all routes except `/healthz`; docs and assets are protected.
- **S4 — Compose**: `deploy/compose.private.yaml` runs a separate container with the private image, a read-only `.htpasswd` volume, the docs volume and `sion_frontend`.
- **S5 — Runbook**: `deploy/PRIVATE.md` covers client slug, htpasswd creation, build args, compose, tunnel/DNS, verification, rollback and offboarding.
- **S6 — Verification**: unit test for `resolveEdition`; `npm run test`, `npm run build`, `npm run lint`; the private bundle contains the banner text and client label; the public build keeps the default edition and the banner is hidden at runtime.
- **S8 — Noindex**: the private instance sends `X-Robots-Tag: noindex, nofollow` and serves `Disallow: /` in `robots.txt`.
- **S7 — No deployment** without explicit user authorization.

## Tasks

- [x] T1: Create this feature document.
- [x] T2: Add edition lib, private banner and test.
- [x] T3: Add `Dockerfile.private` with build args.
- [x] T4: Add private nginx, compose and runbook.
- [x] T5: Add the README section.
- [x] T6: Run tests/build/lint and verify public/private bundles.
- [x] T7: Commit.

## Log

- **L1** (2026-11-23, verbatim): `Lab / aula privada` → `Piloto corporativo/institucional (Recomendado)`.
- **L2** (2026-11-23): Decision: MVP is a private static instance with basic auth, a separate container and a runbook. No full LMS (auth/payments/progress sync), no deployment.
- **L3** (2026-11-23): Implemented `edition.ts` + `PrivateBanner` + `vite-env.d.ts`, `Dockerfile.private`, `nginx.private.conf` (basic auth, noindex, `robots.txt` disallow), `compose.private.yaml`, `deploy/PRIVATE.md` and the `web/README.md` section. Verification: 42 tests pass, public build passes, lint has only the 2 pre-existing warnings, private build contains `Edición privada` and `ACME`.
- **L4** (2026-12-11): T7 closed: the work unit is committed as `6679c43 feat(web): add private gated lab edition` (11 files, 311 insertions). No deployment executed (S7).
- **L5** (2026-12-11): Deployment authorized and executed.
- **L6** (2026-12-11, verbatim): `ok ahora entiendo, si hazlo. Además cambia el dns subdominio a ml.sion.net.ar reemplazando chiqui.sion.net.ar. Me exlico? pregunta interactivamente lo que sea necesario`. Decision: `ml.sion.net.ar` replaces the retired `chiqui.sion.net.ar`; the private instance and its branded login are served at ml.
 `ml.sion.net.ar` replaces `chiqui.sion.net.ar`; client label `SION Academy`; container `chiqui_private_sion_academy`; image `sion/chiqui-web-private:sion-academy-63da74e3`; tunnel `apps-sion` config v49; proxied CNAME `ml`; `chiqui` DNS deleted and `chiqui_web` stopped. Basic auth user `sion` (password delivered out of band). Verified: 401/200, `/healthz` 200, `/docs/ml-clase-01.pdf` 200 `application/pdf`, banner text baked, `X-Robots-Tag: noindex, nofollow`. Code commit `63da74e` on `main` carries the hostname rename.
