# Tests

```
npm test                 run every test file
npm test -- warning      run only files whose name contains "warning"
npm run test:stress      optional: 700 unrelated images against 40 registered ones (about a minute)
```

No Discord connection and no database are needed. The tests use stand-ins for Discord objects (guilds, members, channels, interactions) and an in-memory replacement for the database, and they run against the code in `../src`. A few tests also use real discord.js classes with the network call replaced, and `website.test.js` starts the bot's web server on port 38124.

Each file runs in its own process, prints one line per check, finishes with `N checks passed` and exits with an error naming the failing check if anything is wrong.

| File | What it covers |
|---|---|
| `load.test.js` | All 17 commands build, the main modules load, every relative `require` in `src` resolves |
| `matcher.test.js` | Scam image signatures and matching: copies match, unrelated images do not, old hash-only entries, low-detail images, cross-channel image check |
| `scam-flow.test.js` | `/scam add` end to end (including upgrading an old entry in place) and the scam message listener, using a local image server |
| `sting-handler.test.js` | Sting Operation punishments at all four levels, who is exempt, blocked punishments, spam bursts, cross-channel ignoring administrators |
| `sting-command.test.js` | `/sting` setup, channel, action, options, view and disable |
| `message-deletion.test.js` | The delete helper: real counts, refused batches, permission errors, messages over 14 days, busy channels, parallel sweeps |
| `warning-paths.test.js` | Warning paths: migration that leaves old settings untouched, limits, path independence in escalation, timeout-only levels, forecasts |
| `warning-flow.test.js` | The guided `/warning give`: every step, back, pop-up, double-click safety, other users, expiry, size limits |
| `config-panels.test.js` | `/config warnings` and `/config settings`: every tab, button and pop-up, permissions, limits, autocomplete, `/escalation`, command definitions |
| `user-records.test.js` | Per-path warning counts in user info, and that Sting history is not counted as a warning |
| `v2-conversion.test.js` | Embeds become Components V2 containers and stay inside Discord's 40-component and 4000-character limits |
| `v2-interactions.test.js` | Interaction replies, edits, deferred replies, channel and DM sends all go out as V2 |
| `embed-colors.test.js` | Red for the bad embeds, dark blue for the rest, every mod-log entry red, plus a scan of every titled embed in `src` |
| `website.test.js` | The three pages (well-formed, no third-party requests, escaping, server count) and the real HTTP server (routes, images, caching, HEAD) |

`helpers/images.js` generates the synthetic Discord-style screenshots the image tests use. It is seeded, so every run sees the same images.

## Adding a test

Create `tests/<name>.test.js`, require code from `SRC` (see the first line of any existing file), count your checks and print `N checks passed` at the end. `run-all.js` picks it up automatically.

## Not included

Two throwaway scripts from development are not here because they need things the repository does not have: a side-by-side benchmark of the old and new image matcher (it needs a copy of the old code) and the browser screenshots of the website (they need Playwright).
