// Help screens and navigation rows. Built directly as Components V2 (see view() in v2.js), not as embeds, so the command
// mentions in them reach Discord exactly as written and are clickable (see mentions.js). Pages are functions because a
// mention needs the command IDs, which are only known once the bot has registered its commands.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { SUPPORT_SERVER_URL } = require('../constants');
const { cmd } = require('../mentions');
const { BLUE, view } = require('./v2');

const FOOTER = '-# Use the buttons to explore other categories';
// One entry: the command (a mention, or a bold name for things that are not commands) and what it does.
const entry = (name, text) => `${name}\n${text}`;

const pages = {
    help_warn: () => ({ title: 'Warning Commands', entries: [
        entry(cmd('warning give'), 'Guided: pick the warning path, the level and a reason (premade or your own), then confirm. Shows what escalation the warning will trigger. Give a `level` (its name or number) to skip the guide. Escalation is checked automatically.'),
        entry(cmd('warning remove'), 'Remove a warning from a user via a dropdown and confirm prompt.'),
        entry(cmd('warning list'), 'View all active warnings in the server, paginated 10 users per page.'),
        entry(cmd('warning history'), 'View the last 10 warning history entries for a specific user.'),
        entry(cmd('mywarnings'), 'Check your own active warnings and how long is left on each one.'),
        entry(cmd('timeout give'), 'Apply a Discord native timeout. Duration: `m:s`, `h:m:s`, or `d:h:m:s` (max 28 days).'),
        entry(cmd('userinfo'), "View a user's full moderation profile: warnings, kicks, bans, notes, and more."),
    ] }),
    help_mod: () => ({ title: 'Moderation Commands', entries: [
        entry(cmd('kick'), `Kick a user. Sends a DM, logs to history, posts to mod-log. Optional \`delete_messages\` also deletes their messages from the last X time, like ${cmd('ban give')}.`),
        entry(cmd('channel clear'), 'Recreates a channel with the same settings and an empty history, after a confirmation. With `archive:true` the old channel is kept, locked, in an Archived category instead of deleted.'),
        entry(`${cmd('channel lock')} / ${cmd('channel unlock')}`, 'Locks a channel so only the moderator role (or administrators, if none is set) can send messages. Unlock restores the earlier permissions exactly.'),
        entry(cmd('ban give'), 'Ban a user. Optional timed ban with auto-unban. Optionally delete recent messages (0 to 7 days).'),
        entry(cmd('ban remove'), 'Shows every banned user in dropdowns of 25 (up to four per page, with Previous and Next buttons for larger lists), sorted by name. Select one and enter a reason to unban them.'),
        entry(`${cmd('timeout give')} / ${cmd('timeout remove')}`, 'Apply or remove a Discord native timeout. Duration: `m:s`, `h:m:s`, or `d:h:m:s` (max 28 days).'),
        entry(cmd('userinfo'), 'View account info, roles, active warnings, warn counts per level, kicks, bans, and notes for any user.'),
    ] }),
    help_config: () => ({ title: 'Config Commands', entries: [
        entry(cmd('setup'), 'Opens the setup guide: moderator role, mod log, warning levels, reasons, Sting Operation and a Quick-Start button. It is also posted when the bot joins a server.'),
        entry(cmd('config warnings'), 'One panel with tabs for Levels, Escalation, Reasons and Paths. Add, rename or remove named warning levels (pick a role or create a new one on the spot, plus a duration) and escalation rules, keep a list of premade reasons for the whole server, and create separate warning paths.'),
        entry(cmd('config settings'), 'One panel for the access role (who can use moderation commands, admins always can), the mod-log channel (with a health check and a test button) and whether members get DM notifications.'),
    ] }),
    help_escalation: () => ({ title: 'Escalation Commands', entries: [
        entry(cmd('escalation set'), 'Set a threshold: N warnings at level X, then auto-escalate to level X+1.'),
        entry(cmd('escalation cap'), 'Set the maximum escalation level.'),
        entry(cmd('escalation timeout'), 'N warnings at level X, then auto level X+1 plus a timeout.'),
        entry(cmd('escalation view'), 'Open the Escalation tab of the warnings panel to see and remove rules. Every escalation command takes an optional `path`.'),
    ] }),
    help_notes: () => ({ title: 'Note Commands', entries: [
        entry(cmd('note add'), 'Add a private mod note to a user. Not visible to the user.'),
        entry(cmd('note list'), 'List all notes on a user, with timestamps and which mod added them.'),
        entry(cmd('note remove'), 'View all notes on a user, with timestamps and which mod added them. Use the dropdown here to remove a note.'),
    ] }),
    help_storage: () => ({ title: 'Database Storage', intro: 'Police Bot uses PostgreSQL to store all data persistently. Nothing is lost on restarts.', entries: [
        entry('**warnings**', 'Active warnings with expiry timestamps, user IDs, role IDs, and channel IDs.'),
        entry('**history**', 'Full mod history per server: every warn, kick, and ban.'),
        entry('**configs**', 'Per-server config: warning levels, roles, durations, escalation rules, access role.'),
        entry('**notes**', 'Private mod notes per user.'),
        entry('**scam_hashes / global_scam_hashes**', 'Registered scam image hashes and the words read from them, per-guild and global.'),
    ] }),
    help_features: () => ({ title: 'Other Features', entries: [
        entry('**Scam protection**', `Upload known scam images and any similar image posted is auto-removed. Matches are verified with two hashes and a thumbnail comparison, so unrelated screenshots do not trigger it. Cropped or re-laid-out copies are recognised by the words in the image (OCR), which ${cmd('scam config')} can switch off with \`ocr\`. Every matched image is also sent to the bot owner for review.`),
        entry('**Spam protection**', 'Detects repeated/similar messages and auto-removes with configurable timeouts. Administrators are ignored.'),
        entry('**Cross-channel spam protection**', `Detects the same message or image pasted across multiple different channels (e.g. referral/ad spam, unregistered scam screenshots), see ${cmd('crosspost config')}. Administrators are ignored.`),
        entry('**Sting Operation**', `A trap channel for spam bots and hijacked accounts. Anyone who posts in it is punished: delete only (last 24h), timeout + delete, softban, or ban. Staff are never punished. Open ${cmd('sting view')} for one panel with every setting, or ${cmd('sting setup')} to create the channel.`),
        entry('**Rejoin protection**', 'If a warned user leaves and rejoins, their warning roles are reapplied.'),
        entry('**Timer restoration**', 'On bot restart, all active warning timers are restored from the database.'),
        entry(cmd('invite'), 'Get a pre-configured invite link with all required permissions.'),
    ] }),
};
const HELP_KEYS = Object.keys(pages);

function helpRows(active = '') {
    const p = (id, label, sec = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(active === id ? ButtonStyle.Success : sec ? ButtonStyle.Secondary : ButtonStyle.Primary);
    return [new ActionRowBuilder().addComponents(p('help_warn', 'Warnings'), p('help_mod', 'Moderation'), p('help_config', 'Config'), p('help_escalation', 'Escalation')), new ActionRowBuilder().addComponents(p('help_notes', 'Notes', true), p('help_storage', 'Storage', true), p('help_features', 'Features', true), ...(active ? [p('help_back', 'Back', true)] : []))];
}

// One help page as a ready-to-send payload, or null for an unknown key.
function helpScreen(key) {
    const make = pages[key]; if (!make) return null;
    const { title, intro, entries } = make();
    return view(BLUE, [`## ${title}${intro ? `\n${intro}` : ''}`, entries.join('\n\n'), FOOTER], helpRows(key));
}

// The first help screen: what the bot is and the page buttons.
const helpOverviewScreen = () => view(BLUE, [`## Police Bot\nI'm just your friendly neighbourhood policemen, but I do have some tricks up my sleeve. Press the buttons below to learn about my commands.\n\n\u{1F4CC} **Support Server:** ${SUPPORT_SERVER_URL}`, '-# Mod commands require the configured access role or Administrator'], helpRows());

module.exports = { HELP_KEYS, helpOverviewScreen, helpRows, helpScreen };
