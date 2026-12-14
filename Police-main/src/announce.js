// Where the bot talks to a server's staff: the welcome message, and reports when something it needs is broken.
// The routing is the same as the Notifyer bot's: a private staff channel if there is one, then the owner by DM.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { getConfig, saveConfig } = require('./db');
const { cmd } = require('./mentions');
const { RED, view } = require('./ui/v2');

// Names that suggest a staff channel, preferred within the best group of channels.
const ANNOUNCEMENT_NAME_HINT = /dev|admin|staff|mod|owner/i;
// A role with any of these counts as staff.
const ELEVATED_PERMS = [P.Administrator, P.ManageGuild, P.ManageChannels, P.ManageRoles, P.ManageMessages, P.KickMembers, P.BanMembers];
const REPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;           // at most one report per broken channel per day
const REPORT_MEMORY_MS = 7 * REPORT_COOLDOWN_MS;          // how long a report is remembered in the saved config
const REPORTABLE_CODES = new Set([50013, 50001, 10003]);  // Missing Permissions, Missing Access, Unknown Channel
const lastReport = new Map();                             // `${guildId}:${channelId}` -> time (claimed before the first await)

// Finds a channel to post staff messages in. Prefers a channel hidden from @everyone where every role that can view it is
// a staff role, with dev/admin/staff/mod/owner in the name preferred within that group. Falls back to any @everyone-hidden
// channel, then a channel named like staff or general, then the first channel I can post in. With `viewer` (a member) it
// only considers channels that person can see, so a message meant for them never lands somewhere they cannot read it.
function findAnnouncementChannel(guild, { viewer = null, exclude = null } = {}) {
    const me = guild.members.me; if (!me) return null;
    const everyone = guild.roles.everyone, roles = [...guild.roles.cache.values()];
    const postable = [...guild.channels.cache.values()].filter(c => (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement) && c.id !== exclude
        && c.permissionsFor?.(me)?.has(P.SendMessages) && c.permissionsFor(me)?.has(P.ViewChannel) && (!viewer || c.permissionsFor(viewer)?.has(P.ViewChannel)));
    if (!postable.length) return null;
    const everyoneCanView = c => c.permissionsFor(everyone)?.has(P.ViewChannel);
    const viewerRoles = c => roles.filter(r => r.id !== everyone.id && c.permissionsFor(r)?.has(P.ViewChannel));
    const isStaffRole = r => ELEVATED_PERMS.some(p => r.permissions.has(p));
    const hidden = postable.filter(c => !everyoneCanView(c));
    if (hidden.length) {
        const staffOnly = hidden.filter(c => { const v = viewerRoles(c); return v.length > 0 && v.every(isStaffRole); });
        const pool = staffOnly.length ? staffOnly : hidden;
        return pool.find(c => ANNOUNCEMENT_NAME_HINT.test(c.name)) ?? pool[0];
    }
    return postable.find(c => ANNOUNCEMENT_NAME_HINT.test(c.name) || /general/i.test(c.name)) ?? postable[0];
}

// Sends a message to a channel, then to each user by DM until one works. Resolves to what received it, or null. Never throws.
async function deliver(payload, { channel = null, users = [], dmPayload = payload } = {}) {
    if (channel) { try { await channel.send({ ...payload, allowedMentions: { parse: [] } }); return { channel }; } catch (e) { console.error(`announce: could not post in #${channel.name}: ${e.message}`); } }
    for (const who of users) { // a user, or a function that finds one (so the owner is only looked up when it is needed)
        let u = null; try { u = typeof who === 'function' ? await who() : who; } catch {}
        if (!u) continue;
        try { await u.send(dmPayload); return { user: u }; } catch (e) { console.error(`announce: could not DM ${u.tag ?? u.id}: ${e.message}`); }
    }
    return null;
}
const ownerOf = guild => guild.fetchOwner().then(m => m.user).catch(() => null);

// ── Reports about the mod log ──────────────────────────────────────────────
// What is wrong with the mod-log channel, in words an admin can act on.
function describeLogProblem(guild, channel, cause) {
    const code = cause?.code, me = guild.members.me;
    if (cause === 'not_text') return { noLink: false, problem: `${channel ?? 'The mod-log channel'} is not a text channel, so I cannot post there.`, fix: `Pick a text channel with ${cmd('config settings')}.` };
    if (code === 10003 || (!channel && code !== 50001)) return { noLink: code === 10003, problem: 'Discord says the mod-log channel no longer exists.', fix: `Pick a new one with ${cmd('config settings')}.` };
    if (!channel) return { noLink: false, problem: 'I cannot see the mod-log channel any more. It was deleted, or I lost access to it.', fix: `Give me access to it again, or pick another channel with ${cmd('config settings')}.` };
    const perms = me && channel.permissionsFor?.(me), missing = perms ? [['View Channel', P.ViewChannel], ['Send Messages', P.SendMessages]].filter(([, f]) => !perms.has(f)).map(([n]) => n) : [];
    if (missing.length) return { noLink: false, problem: `I am missing **${missing.join(', ')}** in ${channel}.`, fix: `Open the channel's permissions (Edit Channel, then Permissions) and allow those for me or my role, or pick another channel with ${cmd('config settings')}.` };
    return { noLink: false, problem: `Discord refused the message (${code === 50001 ? 'Missing Access' : 'Missing Permissions'}) even though my basic permissions look fine.`, fix: `Check ${channel} for a permission override on me or my role, or pick another channel with ${cmd('config settings')}. Logging resumes by itself once that is fixed.` };
}

// Tells the server's staff, once a day per broken channel, that mod-log entries are not being delivered. Goes to the staff
// channel (never the broken one), else the owner by DM. Never throws and is safe to call without await.
async function reportLogFailure(guild, channelId, cause) {
    try {
        if (cause !== 'missing_channel' && !REPORTABLE_CODES.has(cause?.code) && cause !== 'not_text') return; // temporary errors are not actionable
        const key = `${guild.id}:${channelId}`, now = Date.now();
        for (const [k, t] of lastReport) if (now - t > REPORT_COOLDOWN_MS) lastReport.delete(k);
        if (lastReport.has(key)) return;
        lastReport.set(key, now); // claimed before any await, so several entries failing at once make one report
        const cfg = await getConfig(guild.id), prev = cfg.logFailureReported?.[channelId];
        if (prev && now - prev < REPORT_COOLDOWN_MS) { lastReport.set(key, prev); return; } // already reported before a restart
        const failing = guild.channels.cache.get(channelId);
        const { problem, fix, noLink } = describeLogProblem(guild, failing, cause === 'missing_channel' ? (failing ? { code: 0 } : { code: 10003 }) : cause);
        const where = failing ? failing.toString() : `<#${channelId}>`;
        // Built directly as Components V2, so the command mention in the fix reaches Discord as written (see mentions.js).
        const blocks = [`## \u26A0\uFE0F I couldn't write to the mod log\nMod-log entries for **${guild.name}** can't be delivered to ${where}. Entries that could not be posted are not stored, so fix this soon.`,
            `**What's wrong**\n${problem.slice(0, 1000)}`, `**How to fix it**\n${fix.slice(0, 1000)}`, `-# Server: ${guild.name} | You will only get this once a day per channel`];
        const link = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`https://discord.com/channels/${guild.id}/${channelId}`).setLabel((failing ? `Open #${failing.name}` : 'Open channel').slice(0, 80));
        const sent = await deliver(view(RED, blocks, noLink ? [] : [new ActionRowBuilder().addComponents(link)]), { channel: findAnnouncementChannel(guild, { exclude: channelId }), users: [() => ownerOf(guild)] });
        if (!sent) { lastReport.delete(key); return; } // nothing went out: the next failure may try again
        console.log(`announce: mod-log failure report for ${guild.name} sent to ${sent.channel ? `#${sent.channel.name}` : 'the owner by DM'}`);
        const fresh = await getConfig(guild.id);
        fresh.logFailureReported = Object.fromEntries(Object.entries({ ...fresh.logFailureReported, [channelId]: now }).filter(([, t]) => now - t < REPORT_MEMORY_MS));
        saveConfig(guild.id, fresh);
    } catch (e) { console.error(`announce: reportLogFailure (${guild?.id}):`, e.message); }
}

module.exports = { ANNOUNCEMENT_NAME_HINT, REPORT_COOLDOWN_MS, deliver, describeLogProblem, findAnnouncementChannel, lastReport, ownerOf, reportLogFailure };
