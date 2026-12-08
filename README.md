# Police---DC-Bot
The ultimate moderation bot for discord.
# Commands
## Moderation:
- **/warning give:** Gives a warning through a guided message: pick the warning path, then the level, then a reason (a premade one or your own), and confirm. The confirmation shows the role, the member's existing warnings on that path and what escalation this warning triggers. Give a `level` (its name or number, it autocompletes) to skip the guide.
- **/warning remove:** Manually removes the selected warning from a user.
- **/kick:** Kicks a user. The optional `delete_messages` option also deletes their messages from the last X time (for example `1:0:0` is one hour), the same sweep as `/ban give`.
- **/timeout give:** Gives a configurable length timeout to a user.
- The `reason` option of `/warning give`, `/timeout`, `/kick` and `/ban` autocompletes from the server's premade reasons. Typing your own text works too.
- **/timeout remove:** Remove the timeout from a user.
- **/kick:** Kicks the user
- **/ban give:** Bans the user and deletes their messages in the last (configurable time). Can also be set to unban after set time.
- **/ban remove:** Unbans the user.
## Config:
- **/config warnings:** One panel with tabs for **Levels** (add, rename or remove a warning level: a name, a role and how long it lasts; pick an existing role or press **Create a new role** to make one in the same step), **Escalation** (rules, timeout rules and the level cap), **Reasons** (premade reasons for the whole server, up to 25, fully editable) and **Paths**.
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

## Channel tools and setup:
- **/channel clear [channel] [archive] [reason]:** Recreates a channel with the same name, topic, slowmode, category, position and permissions (and the thread and forum settings discord.js does not copy) and an empty history. A confirmation comes first. The old channel is deleted, or with `archive:true` kept, renamed `archived-<name>`, locked read-only and moved to the Archived category (a second one is made when the first holds 50 channels; the name is `ARCHIVE_CATEGORY_NAME`). If the channel was the mod-log or Sting channel the settings follow it, and a lock carries over. The Rules and Community updates channels are refused because Discord cannot delete them. Needs Manage Channels (and Manage Roles to archive).
- **/channel lock [channel] [reason]** and **/channel unlock [channel]:** A lock stops @everyone from sending, reacting and using threads, switches off any other explicit allow (those would override it), and keeps the access role (or only administrators when none is set) and the bot able to write. What it changed is saved so unlock restores it exactly. The Sting channel cannot be locked.
- **/setup:** The setup guide, also posted when the bot joins, in a private staff channel (see below), else by DM to whoever added me, else to the owner. Goals: moderator role, mod log, warning levels, premade reasons, Sting Operation, protection. **Quick-Start** creates a private #mod-log and three starter warning roles and levels after showing exactly what it will do. The website button uses `WEBSITE_URL` (default the Render URL). The invite link now also asks for Manage Channels.

## Where staff messages go:
- The welcome message and problem reports use the same routing as the Notifyer bot (`src/announce.js`): a text channel hidden from @everyone where every role that can see it has a staff permission (Administrator or any Manage/Kick/Ban permission), preferring names like dev, admin, staff, mod or owner; else any @everyone-hidden channel; else a channel named like staff or general; else the first channel I can post in. For the welcome message only channels the person who added me can read are considered.
- If posting there fails, it goes by DM to the person who added me (welcome) and then to the server owner.
- **Mod-log problem report:** when I cannot post in the mod-log channel (Missing Permissions, Missing Access, deleted or not a text channel) the staff channel gets one report per broken channel per day saying what is missing and how to fix it, with a button to open the channel. If there is no staff channel (or the log channel is the only one) the owner gets it by DM. Temporary network errors are not reported. The time of the last report is kept in the server config.

## Scam images: text matching and owner copies:
- **OCR:** `/scam add`, `/globalhashes add` and the near-match buttons also read the words in the image (tesseract.js with the English data from `@tesseract.js-data/eng`) and store them with the entry in a new `ocr` column. A new image that matches nothing by picture is read too, and matches an entry when most of the shorter text appears in the longer one (3-character pieces, at least 80%), both texts are at least 30 characters and 5 words, and the shorter is at least 40% of the longer. That catches crops and re-laid-out copies that no longer look like the registered image. Entries added before this have no text until the same image is added again (`/scam add` then says "Text Added To Existing Entry"). `/scam config ocr:false` switches it off for a server, `SCAM_OCR=off` for the whole bot.
- **Safety:** one image is read at a time, at most 6 wait (more skip OCR, hash matching still runs), a read times out after 8 seconds, the engine starts on first use and stops after 10 idle minutes, results are cached per image, and any failure just means no text match. English text only.
- **Owner copies:** every matched image (server or global list, by picture, crop or text) is sent by DM to `SCAM_FORWARD_USER_ID` (default the bot owner) with the image attached and the server, channel, user, matched entry, how it matched and what was done. One DM about every 1.5 seconds (`SCAM_FORWARD_INTERVAL_MS`), at most 50 waiting, at most 40 MB of images held, files over 8 MB go as links. `SCAM_FORWARD_TO_OWNER=off` switches it off. The Privacy Policy says so.
- **Spam protection** now ignores administrators, like cross-channel detection.

## Clickable commands:
- `src/mentions.js` turns a command name into Discord's clickable mention (`</warning give:ID>`). The IDs are different for every bot application (your Beta bot and the live bot), so nothing is hardcoded: when the bot registers its commands on startup, Discord returns each command with its ID and `setCommands()` remembers them. A subcommand uses its parent command's ID. Until the IDs are known, or for a command that does not exist, `cmd()` falls back to the same words as inline code.
- The important screens are built directly as Components V2 (`view()` in `src/ui/v2.js`) instead of embeds that get converted, so the mentions in them reach Discord exactly as written: all seven `/help` pages and the overview, the welcome message, every setup guide step, Quick-Start, and the staff report about the mod log. Other messages keep using embeds, with `cmd()` in their text.
- Mentions are not rendered inside inline code, embed titles, footers, button or menu labels, so `cmd()` is only used in body text. `tests/mentions.test.js` fails if a source file writes a command as inline code instead of using `cmd()`.

## Reliability notes (deep bug check):
- Database: the connection pool has an error listener (an idle connection dropped by the database used to be able to stop the bot), writes to the same row are sent in order (a warning saved and then deleted can no longer be resurrected by the older write finishing last), and two first requests for the same server share one config object.
- Timed bans: a pending automatic unban is replaced when the member is banned again, cancelled by a permanent ban, and cancelled when they are unbanned by hand. Before, the old timer could lift a newer ban early.
- Member lookups for `/timeout`, `/ban`, `/kick`, `/warning remove` and the unwarn confirmation fall back to Discord when the member is not in the capped cache.
- `/ban` and `/kick` share one `delete_messages` sweep, so they count and report the same way (failed deletions now mark the sweep incomplete for `/ban` too).
- Registered scam images load with their stored text at startup (the startup query used to leave the `ocr` column out, so text matching stopped after every restart), and owner copies of matched images are referenced by the media gallery so the picture is shown.
- A warning for a server the bot is no longer in is removed instead of being retried at every restart; spam removal messages count what was really removed; the warning list no longer fails for a user with very many warnings.

## /ban remove:
- Every banned user can be reached. They are sorted by name and spread over dropdowns of 25 (Discord's limit), up to four dropdowns per page (100 users), with Previous and Next buttons under them when there are more. The list is fetched again on every page click, and the whole ban list is loaded by paging through Discord's 1000-per-request limit (capped at 10,000).

## What OCR saw:
- Every page that registers a scam image (`/scam add`, `/globalhashes add`, the "text added" page, and the add buttons on a review) now shows the text OCR read, as written, in a code block, with the word count and how sure the reading was. When the text is not stored it says why (nothing found, image too small, too little text, not clear enough, or text reading switched off for the server) and still shows what was seen. The text is shown in a code block as plain characters, so nothing in it can format, link or ping.

## OCR on a slow host:
- OCR is on by default for the whole bot (`SCAM_OCR=off` switches it off) and for every server (`/scam config ocr:false` switches a server off).
- Render's free plan gives the bot a small share of a CPU, so the engine's first start and each reading can take many seconds. The limits are therefore generous and can be changed with env vars: `SCAM_OCR_TIMEOUT_MS` (an incoming image, default 30000), `SCAM_OCR_REGISTER_TIMEOUT_MS` (registering an image, default 180000) and `SCAM_OCR_WARMUP_MS` (the first start, default 240000).
- The slow first start runs once, in a warm-up with its own limit, and does not count against an image (before, every image timed out and restarted the engine, so nothing was ever read). Only the part of an image that has content is read: plain borders are cut away and small images are enlarged, so a screenshot of a few lines on a big white page is read as a small strip. The logs show `ocr: engine ready in N s`, and `ocr: reading took N s` for readings over 5 seconds. When reading fails the registration page says why.
