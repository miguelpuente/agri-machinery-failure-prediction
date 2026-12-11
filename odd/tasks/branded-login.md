# Branded login — replace basic auth with a form + session

> **Feature task (ODD)** — created 2026-12-11.
> **Locator**: `odd/tasks/branded-login.md`
> **Branch**: `main`.
> **Delivery strategy**: work-unit commits.
> **Test runners**: `node --test` (`web/auth`), `npm run test`, `npm run build` (`web`), nginx config check.

## Objective

Replace the browser-native HTTP Basic Auth dialog on the private lab at `ml.sion.net.ar` with a branded login form coherent with the Sion Machine Learning site, backed by a small auth service and a signed session cookie. The demo credentials stay `sion` / `sion`, sourced from the existing bcrypt htpasswd file.

## Specs

- **S1 — Branded login**: `GET /login` serves an HTML form using the site tokens (`--color-ink #05080d`, `--color-panel #0b1118`, `--color-line #1c2b33`, `--color-mist #8fa6a3`, `--color-foam #e6f1f0`, `--color-sion #00d1b2`), Inter/Outfit fonts, the `S` mark and the text `Edición privada · SION Academy · Piloto`.
- **S2 — Credentials**: usernames/passwords are validated against the existing bcrypt `.htpasswd` file mounted read-only; no plaintext password or hash is committed. The demo pair remains `sion` / `sion`.
- **S3 — Session**: `sion_ml_session` cookie is `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, signed with HMAC-SHA256 and a secret of at least 32 characters, 12-hour TTL, no server-side store. Logout clears it.
- **S4 — Gate**: every route requires a valid session except `/login`, `/login.css`, `/logout`, `/healthz`, `/robots.txt`, `/fonts/*`, `/favicon.svg` and the internal `/_auth` subrequest. Unauthenticated requests redirect to `/login?next=<path>`.
- **S5 — Hardening**: login POST is rate-limited in nginx, accepts only `application/x-www-form-urlencoded` bodies up to 4 KB, returns a generic error on failure, compares against a dummy bcrypt hash for unknown users, validates `next` as a same-origin absolute path (no `//`, no `/\`), and never sets an open redirect. Gated responses must never be cached by Cloudflare (`Cache-Control: private`), including `/docs/` and `/assets/`.
- **S6 — Deployment**: a new `ml_auth` container joins `sion_frontend`; the tunnel stays pointed at `chiqui_private_sion_academy:80`; the cookie secret lives in `/opt/sion_factory/storage/chiqui/private/auth.env` (mode 600, outside the repo); the public `chiqui.sion.net.ar` remains retired.
- **S7 — Verification**: unit tests for password verification, cookie signing/tampering/expiry and `next` validation; integration tests for login/verify/logout; `nginx -t` with the auth upstream; end-to-end curl on `https://ml.sion.net.ar` (`302` without session, `200` login page, `200` with session, `303` login success, `200` PDF with session, internal auth-service `/verify` `401` without cookie — the public `/verify` is gated and returns `302` — no `WWW-Authenticate`).
- **S8 — Out of scope**: no change to the learning content, labs or the retired public site; no user management UI; no password reset flow.

## Tasks

- [x] T1: Create this feature document.
- [x] T2: Implement the auth service (`server.js`) and its unit tests with observed RED → GREEN.
- [x] T3: Implement the branded `login.html` / `login.css`.
- [x] T4: Update `nginx.private.conf` and `compose.private.yaml`.
- [x] T5: Run local tests, web tests/build and the nginx config check.
- [x] T6: Deploy the auth + static images, the env file and the compose stack; run the end-to-end checks.
- [x] T7: Update the deploy docs and commit the work units.

## Log

- **L1** (2026-12-11, verbatim): `mejora el diseño del login para hacerlo coherente con el sitio, me explico? pregunta interactivamente lo que sea necesario`.
- **L2** (2026-12-11): Decision: custom login service (user chose `Login propio a medida` over oauth2-proxy or a native-popup tweak). Native HTTP Basic Auth cannot be styled; a form + cookie session is required.
- **L3** (2026-12-11): Design tokens copied from `web/src/index.css`; credentials remain `sion` / `sion` for the LinkedIn demo and the existing htpasswd file is the source of truth.
- **L4** (2026-12-11): T2-T5 done. Auth service (`web/auth/server.js`, Node 24 + bcryptjs) with unit/integration tests: RED (missing module) → GREEN 4/4; `login.html`/`login.css` use the site tokens and a headless-Chrome screenshot was checked. Nginx uses `auth_request` with a branded redirect; login POSTs are rate-limited by `CF-Connecting-IP` with an 8 KB body cap; `compose.private.yaml` adds `ml_auth`. Verification: `node --test` 4 pass, web `npm run test` 42 pass, `npm run build` OK, `nginx -t` OK, local Docker E2E (302 gate, 200 login, 303 login success, 200 with cookie, asset 302 without cookie/200 with cookie, fonts/healthz public).
- **L5** (2026-12-11): T6-T7 done. Deployed images `sion/chiqui-auth:874b47f9` and `sion/chiqui-web-private:sion-academy-03a6284`; containers `chiqui_private_sion_academy` and `chiqui_private_sion_academy_auth` healthy; cookie secret in `/opt/sion_factory/storage/chiqui/private/auth.env` (mode 600, outside the repo). Live E2E: `/` → relative `302 /login?next=/`, `/login` 200 branded, `POST /login` 303 + signed cookie, `/` 200 with cookie, `/assets/*` 302 without cookie / 200 with it, `/fonts/*` and `/healthz` public, PDF 200 `application/pdf`, logout 303, no `WWW-Authenticate`. Fixed a redirect downgrade: nginx emitted `http://` because the origin sees HTTP behind Cloudflare; `absolute_redirect off` in `03a6284` keeps it relative. Docs updated in `web/deploy/README.md` and `web/deploy/PRIVATE.md`.
- **L6** (2026-12-11): Independent verifier found one high blocker and two medium issues. Fixed: (1) Cloudflare cached gated `/docs/` and `/assets/` because `expires` advertised public caching — removed the public `expires` and added `Cache-Control: private always` at the server level; (2) login POST now rejects non-form content types with `415` and the 4 KiB limit returns a clean `413` instead of a socket reset; (3) template interpolation uses replacer functions so `$` patterns in `next` cannot expand; raw `next` now preserves query parameters. Restored the `gzip` block and fixed the `htpasswd` mode in `PRIVATE.md` to 644. Auth tests expanded to 10 (all pass); web tests 42 pass; `nginx -t` OK. Redeployed as `ab65b760`: host cache purged via the Cloudflare API; no-cookie PDF now returns `302` with `cf-cache-status: BYPASS`, authenticated PDF `200` with `Cache-Control: private`, and the next no-cookie request is `302` again. Live probes: JSON login `415`, 4097-byte body `413`, `$`-pattern template safe, query string preserved, `nginx -t` inside the container OK. Final images: `sion/chiqui-auth:ab65b760` and `sion/chiqui-web-private:sion-academy-ab65b760`.
