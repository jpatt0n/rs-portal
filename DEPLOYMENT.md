# Rendered Senseless Portal Deployment

## Prepare the receiver

Keep this checkout beside `UnityRenderStreaming`. The shared setup in
`../UnityRenderStreaming/WebApp/DEVELOPMENT.md` checks the Node pin and
compares both receiver trees byte for byte before installing. After pulling
changes to the WebApp, run its setup script before launching the host.

Make receiver changes in UnityRenderStreaming. Run
`./scripts/sync-renderstreaming-client.ps1 -Check` on Windows or
`./scripts/sync-renderstreaming-client.sh --check` on macOS and Linux.
Omit the check flag to copy intended edits into the portal, then review the
diff. Update `src/pages/Access.tsx` separately for markup changes.

## Runtime updates

The deployed portal serves static assets, the PHP status endpoint and a signed Twitch webhook. Node runs in the build workflow and the local Vite server. The streaming origin and standalone server come from UnityRenderStreaming. Keep both `.nvmrc` files in sync. After the [December 2026 Node security update](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability), restart development servers and rebuild any executable with the patched runtime. Publishing this portal alone cannot update a running show host.

## Build locally
1. Use the Node release in `.nvmrc` and install the lockfile.
   ```bash
   npm ci --ignore-scripts
   ```
2. Check and build the site.
   ```bash
   npm run lint
   npm run build
   ```
3. Push to `main`. `.github/workflows/deploy.yml` builds and deploys over FTPS
   using the repository's existing FTP secrets. Cloudflare caches the resulting
   site; it is not the build host. For a manual deployment, upload `dist/` to the
   same cPanel document root for `renderedsenseless.com`.

Both uploads use the hosting provider's cPanel hostname in `FTPS_HOST` in
`.github/workflows/deploy.yml`. The workflow verifies the FTPS certificate
and stops if the connection fails. It no longer reads the old `FTP_SERVER`
secret or depends on a DNS alias in a separate domain.

After a hosting migration, confirm the new server name in cPanel and verify
its FTPS certificate before changing `FTPS_HOST`. Keep the login credentials,
port and destination in GitHub Actions secrets.

The build gives the complete receiver tree a content-derived URL under
`/rs/releases/<version>/`. Upload that directory **before** publishing the new
`index.html` and Vite assets, and retain older release directories for clients
that still have the previous page open. Local development continues to use `/rs`.
Changing any mirrored receiver file changes the release URL on the next build;
relative imports, styles and audio worklets all stay within that release. The
GitHub workflow uploads the release first, with per-release FTP state, then
publishes the site while excluding release directories from root synchronization.
Production jobs are serialized so two pushes cannot interleave their uploads.

Upload `dist/.htaccess` too (enable hidden files in the upload tool). Purge cached
HTML for both `renderedsenseless.com` and `www.renderedsenseless.com` when deploying.
Cloudflare rules must respect the HTML's no-cache headers. Verify `/access` on
both hostnames loads the new `/rs/releases/<version>/receiver/js/main.js`.

This matters for the audio fix: on September 12, 2026, the apex hostname served
the old muted player while `www` served the updated player, both with
`Cache-Control: public, max-age=604800`. Updating files at the old `/rs` URLs did
not reliably update clients. Do not rely on a query string on `main.js` alone:
its relative imports would still use the cached, unversioned URLs.

## Routing and audio delivery

[public/.htaccess](public/.htaccess) is the source of truth for the production
rewrite and cache headers. Vite copies the file to the root of dist. An
`/access` refresh must resolve to the latest HTML. Verify that the current
release's `receiver/js/microphone-output.js` and `receiver/js/mic-recorder.js` return JavaScript. Voice isolation runs on the Unity host.
The directory hash changes whenever the receiver's bytes change.

## Twitch live status

The Twitch row in Broadcast Portal reads `/twitch-status.php` on the same origin.
The host needs PHP 8.1 or later with cURL, HTTPS and a writable private folder.
Use a separate confidential Twitch website application for the portal. Its
[client credentials grant](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/#client-credentials-grant-flow)
only needs an app token to read [Get Streams](https://dev.twitch.tv/docs/api/reference/#get-streams).
The digest also uses this website app for its two stream events. Keep the show's own EventSub and chat login separate.

Store `.rs-helix/client.json` one directory above the document root, accessible to
the PHP owner only (directory 0700, file 0600). The JSON object has two string
fields, `id` and `secret`. Never put those values in Vite variables, Git, web
pages or build artifacts. The host creates its private `status.json` cache here.
When rotating the app, replace the private credential file and remove that cache.

Each visible page checks on load, every 30 seconds and when returning to the tab.
The endpoint shares one result for 25 seconds across viewers. It renews the app
token shortly before expiry and retries once on HTTP 401. A valid empty
stream list means offline. A missing credential, invalid response or outage
returns HTTP 503 and the portal shows “Status unavailable”. A local Vite server
does not run PHP, so this is also the expected local state without a mock.

Run `php tests/twitch-status.php` to check the offline fixtures. With Playwright Core
and Chromium available, set `CHROMIUM_PATH` and run `node tests/home-ui.cjs`
after the build to exercise desktop and mobile status transitions. Verify both
hostnames respond with JSON containing only `status` and `checkedAt` on success.
The website does not send anything to Twitch chat.

## Model request mail

Deploy the [private digest worker](digest/README.md) separately from the portal build.
Only the signed Twitch receiver belongs in the public tree. Never sync the private directory to the website.

## Audience catalog

The `/models/` link is a full page navigation to a separate static directory.
Publish it from Lawgiven's `Tools/Broadcast/ModelGuide` after its export and
browser checks. Preserve that directory when updating the portal. It references
the portal logo and HUD font under `/assets/`. Verify a search and copied
command, the Broadcast Portal link, the Twitch state and the X link to
[HostbotRS](https://x.com/HostbotRS) after deployment. The Unity `!models`
handler ships with the show build independently.
