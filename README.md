# Police---DC-Bot
The ultimate moderation bot for discord.
# Commands
## Moderation:
- **/warning give:** Gives a warning through a guided message: pick the warning path, then the level, then a reason (a premade one or your own), and confirm. The confirmation shows the role, the member's existing warnings on that path and what escalation this warning triggers. Give a `level` (its name or number, it autocompletes) to skip the guide.
- **/warning remove:** Manually removes the selected warning from a user.
- **/timeout give:** Gives a configurable length timeout to a user.
- The `reason` option of `/warning give`, `/timeout`, `/kick` and `/ban` autocompletes from the server's premade reasons. Typing your own text works too.
- **/timeout remove:** Remove the timeout from a user.
- **/kick:** Kicks the user
- **/ban give:** Bans the user and deletes their messages in the last (configurable time). Can also be set to unban after set time.
- **/ban remove:** Unbans the user.
## Config:
- **/config warnings:** One panel with tabs for **Levels** (add, rename or remove a warning level: a name, a role and how long it lasts), **Escalation** (rules, timeout rules and the level cap), **Reasons** (premade reasons for the whole server, up to 25, fully editable) and **Paths**.
- **/config settings:** One panel for the access role (who can use the mod commands, admins always can), the mod-log channel (checked for problems, with a test button) and DM notifications.
## Warning paths:
- A path is its own ladder: separate named levels, escalation rules and cap. Strikes never count across paths.
- Add a path from the Paths tab and name it yourself. Up to 5 paths per server.
- A server set up before paths existed keeps its levels as a path called Default path. Nothing is rewritten: the old settings are copied on the first edit and the originals are left alone.
## Escalation:
- **/escalation set:** Configure how many level X warnings you need to automatically bump up to a level Y.
- **/escalation cap:** Sets the cap of the warnings, where any additional warning won't escalate.
- **/escalation timeout:** Adds a special threshold where the user gets a configurable timeout.
- **/escalation view:** Opens the Escalation tab of the warnings panel.
- Every escalation command takes an optional `path` (it autocompletes). The Escalation tab does the same with buttons.
## Scam Protection:
- **/scam add:** Upload a known scam image to register it. Any similar image posted in the server will be automatically removed.
- **/scam config:** Configure scam protection settings including enabling/disabling detection, whether to delete messages, timeout duration, and match strictness (0 to 8, default 6, lower is stricter).
- **/scam list:** Lists all registered scam images with their IDs, labels, who added them and let's you delete them.
- **Matching:** each registered image stores a dHash, a pHash and a 32x32 thumbnail. A post only counts as a match when the thumbnails correlate strongly and the hashes agree, so unrelated screenshots with a similar layout do not trigger it. Images registered before this change keep working under stricter rules; run `/scam add` with the same image again to upgrade them in place.
## Sting Operation:
- **/sting view:** One panel with the current settings (status, channel, level, timeout length, warning message, daily rename, anything that needs attention) and every control: a level menu, a channel menu, and buttons for on/off, timeout length, the warning message and the daily rename.
- **/sting setup:** Creates a trap channel that everyone can see and post in, switches the trap on and ends on the same panel. Real members have no reason to post there, spam bots and hijacked accounts do.
- Levels: delete only (their last 24h of messages), timeout + delete, softban (ban then unban, deletes last 24h) or ban (permanent, deletes last 24h).
- Staff are never punished (Administrator, Manage Messages, Manage Server or the access role), so test it with an alt account. Hits are logged to the mod-log channel and added to the user's history.
## Spam Protection:
- **/spam config:** Configure spam detection settings including enabling/disabling, how many similar messages trigger it, the time window, similarity threshold, whether to delete messages, and timeout duration.
- **/spam view:** Shows the current spam protection configuration.
## Cross-channel Protection:
- **/crosspost config / view:** Catches the same message or image pasted into several channels. Administrators are ignored.
## Messages:
- **/messages delete:** Delete messages in one channel with filters like only deleting from a specific user, deleting in the last x hours and setting the amount of messages deleted.
- **/messages purge:** Delete all of the selected users messages across all channels that were sent in the last x hours.
- **Deleting:** Discord only bulk-deletes messages under 14 days old and refuses a whole batch if one message in it cannot be deleted. The bot retries a refused batch one message at a time, deletes older messages one by one (up to `DELETE_OLD_MAX`, default 200, per run), sweeps several channels at once, and reports what it could not finish (permissions, scan limit, time limit) instead of claiming success.
## Admin:
- **/warning history:** Shows the warning history of a specific user.
- **/warning list:** Shows all active warning in the server.
- **/userinfo:** View account info, roles, active warnings, warn counts per level, kicks, bans, and notes for any user.
## Notes:
- **/note add:** Adds a note to a user.
- **/note remove:** Views all of the users notes and gives you the option to delete them.
## Other
- **/help:** Shows all commands available.
- **/mywarnings:** Shows you how much time is left on your warnings.
- **/invite:** Creates an invite for the bot with all the permissions the bot needs.

# AI Use:
- The bot is mostly vibecoded with Claude, however
- A lot of effort, manual bugtesting and time has went into making this bot super polished.
- The bot is something I am passionate about, and me using AI does not change the fact that I worked very hard to make it.
## Appearance:
- Every message the bot sends (replies, panels, DMs, mod-log posts) is a Components V2 container, in one style: a heading, text sections divided by separators, and buttons or menus under the container. This is done in one place (`src/ui/v2.js`), so any new embed is converted automatically.
- The side color is red for the bad embeds (a warning given, bans, kicks, timeouts, removals, and every mod-log entry) and dark blue for everything else. The blue is `UI_ACCENT_COLOR` (hex, default `1E40AF`). Plain-text error replies stay plain text. Messages sent before this update keep their old look until they are sent again.
## Website:
- The bot serves a small site from the same web server as `/health`: a landing and status page (with the live server count), the Terms of Service and the Privacy Policy. It is plain server-rendered HTML with a light and dark theme, no scripts and no third-party requests. The pages are in `src/web/pages.js` and the banner is `src/web/banner.jpg`.
- Optional environment variables: `GITHUB_URL` (footer link, defaults to the repository), `TOPGG_URL` (adds a top.gg link when set), `LEGAL_CONTACT_EMAIL` (shown as a contact address in the legal pages) and `RENDER_EXTERNAL_URL` (the site's public address, used for the link preview image; Render sets it itself).
- If you change what the bot stores or how it handles messages, update the Privacy Policy in the same commit and bump `LEGAL_LAST_UPDATED` in `pages.js`.
## Tests:
- `npm test` runs the whole suite (14 files, about 450 checks, around 10 seconds) with no Discord connection or database. `npm test -- warning` runs only the files whose name contains "warning". See `tests/README.md` for what each file covers.

## Mod log:
- Every moderation action and every settings change is posted to the mod-log channel: warnings (issued, auto-escalated, expired, removed, reinstated on rejoin), timeouts, kicks, bans, unbans, message deletions, notes, scam, spam, cross-channel and Sting Operation hits, and changes to levels, reasons, paths, escalation, protection settings, the scam registry and the sting.
- If posting fails, the reason (missing permissions, channel gone) is written to the Render logs, and `/config settings` shows what is wrong and has a **Send test log** button.
