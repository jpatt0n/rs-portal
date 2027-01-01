# Rendered Senseless model request mail

The cPanel account runs `cd "$HOME/.rs-digest" && /usr/local/bin/php worker.php >/dev/null 2>&1` every five minutes. No visitor, show PC or Unity login is needed. All paths below are in `~/.rs-digest/` unless specified. Keep the directory at 0700 and data at 0600. Never publish this directory.

## How to stop and restart

- **Stop automatic sends** by removing the empty `enabled` file in cPanel File Manager (show hidden files). Allow an attempt already in progress to finish. A separately approved one-hour `test.json` can still run. Remove that file to cancel a pending test.
- **Stop all worker activity** by removing just the above entry from Cron Jobs. Signed events can still arrive. For complete retirement also remove only this callback's two subscriptions in the website app and withdraw the public receiver.
- **Start fresh** after approval by creating a new empty `enabled` file. Its server modification time is the activation boundary. Earlier stream starts, including pending and failed sends, stay excluded. Never restore an old marker with its timestamp intact. Check `run.json` after a tick.

## Read the private records

1. `health.json` gives the last invocation, elapsed time, peak memory and PHP limit. If more than ten minutes old, check the cron line, worker permissions and cPanel Resource Usage. `run.json` keeps the last successful run separately from the latest attempt, topic checks, activation and items needing attention. Times are UTC Unix seconds unless formatted. `failures.log` records failures without request content or secrets.
2. `events.json` records signed notifications and the five-minute Helix check. Both [Twitch topics](https://dev.twitch.tv/docs/eventsub/reference/stream/) should be enabled. The worker reconciles them hourly. It uses only the existing website app in `../.rs-helix/client.json`. Keep the generated token and webhook secret private.
3. `schedule.json` shows each stream ID and cutoff. A live observation or signed offline timestamp must establish at least 600 seconds. Twitch supplies no exact end time in the offline event. Delayed notices can affect borderline cases. A short test never anchors a group. The first qualifying start plus 12 elapsed hours is the cutoff. Qualifying restarts before it share that digest. An unconfirmed stream cannot trigger mail.
4. The worker reads `../.rs-model-requests/inbox.json` under its existing lock only when due. The interval includes the previous seven days up to but excluding the cutoff, even on a late run. Dates display in Chicago time. The catalog owns 30-day expiry. The worker keeps no copy of viewer content and holds expired windows for review. Delivered mail follows each inbox's retention settings.

## Resolve delivery trouble

`receipts.json` tracks each stream and role separately. An Exim acceptance is a queue receipt. Check cPanel Track Delivery and search Gmail with `in:anywhere rfc822msgid:MESSAGE_ID` using the saved ID. Check Spam and authentication in Show original. A definite rejection retries after 5, 15, 60, 180 and 360 minutes. An uncertain or interrupted attempt never retries automatically.

From the private directory, use one of these commands with the actual key and role (`show` or `producer`). Run only after checking the previous outcome. They run a normal worker tick too.

```sh
/usr/local/bin/php worker.php confirm-received stream-123 show
/usr/local/bin/php worker.php retry-confirmed-unsent stream-123 producer
```

Automatic delivery must still be active for that episode to retry. Never delete the ledger to force a retry. Test keys are separate, expire in an hour and never become real reports.

## Install or roll back

Use PHP 8.1+ CLI with cURL, mbstring, intl, proc_open and local Exim. Upload only the PHP files from this folder to the private directory, service.php last. The sole public addition is `public/twitch-online.php` in the portal root. Use private `addresses.json` with `show` and `producer` fields. After approval, stage a sample with `test.json` containing a unique `id` starting with `test-` and integer `created` Unix time. Verify both Gmail inboxes before activating. Back up changed files privately, preserve modes and verify upload hashes. Roll back by stopping cron, restoring the previous code and keeping credentials, event history and receipts intact.

Run `php tests/model-digest.php` and `php tests/digest-capacity.php` locally from the portal root. The fixtures never send mail.
