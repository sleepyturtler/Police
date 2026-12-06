// Permission checks, mod-log posting, durations, bulk delete and the @everyone ping check.
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { reportLogFailure } = require('./announce');
const { DELETE_CONCURRENCY, DELETE_OLD_MAX } = require('./constants');
const { getConfig } = require('./db');

// Every ban in the server. Discord returns at most 1000 per request, so this pages through them (capped, so a huge list cannot hold the bot up).
async function fetchAllBans(guild, maxPages = 10) {
    const all = [];
    let after;
    for (let i = 0; i < maxPages; i++) {
        const batch = await guild.bans.fetch({ limit: 1000, ...(after ? { after } : {}) });
        const items = [...batch.values()]; all.push(...items);
        if (items.length < 1000) break;
        after = items.reduce((max, b) => (BigInt(b.user.id) > BigInt(max) ? b.user.id : max), items[0].user.id);
    }
    return all;
}

// The member, from the cache or else from Discord (null when they are not in the server). The member cache is capped per server
// (see client.js), so a real member can be missing from it: looking only in the cache made commands answer "not in this server".
async function memberOf(guild, userId) {
    return guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
}

// ── Mod log ────────────────────────────────────────────────────────────────
// Every entry is red, whatever color the embed was built with. Posting never throws, and every way it can fail is written
// to the console (once per server and reason every 10 minutes, so a broken channel does not flood the logs): a log that
// silently skips entries is worse than none. A failed send is retried once when the cause looks temporary.
const LOG_WARN_EVERY_MS = 10 * 60 * 1000, LOG_RETRY_MS = 1500, logWarned = new Map();
function logWarn(guildId, key, text) {
    const id = `${guildId}:${key}`, last = logWarned.get(id) ?? 0;
    if (Date.now() - last < LOG_WARN_EVERY_MS) return;
    if (logWarned.size > 500) logWarned.clear();
    logWarned.set(id, Date.now()); console.error(`modlog: ${text} (server ${guildId})`);
}
const CODE_TEXT = { 10003: 'the channel no longer exists', 50001: 'I cannot see the channel (Missing Access)', 50013: 'I lack permission to post there (Missing Permissions)', 50035: 'Discord rejected the message as invalid', 40005: 'the message was too large' };
const errorText = e => CODE_TEXT[e?.code] ?? e?.message ?? 'unknown error';
const transient = e => e?.code === undefined || e?.status >= 500 || e?.code === 'ECONNRESET' || e?.code === 'ETIMEDOUT' || e?.name === 'AbortError';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Sends one message to the mod-log channel. Resolves { message } when it was posted, { skipped: text } when there is
// nothing to post to (no channel set), or { error: text } when posting failed.
async function deliverLog(guild, guildId, payload, { report = true } = {}) {
    const cfg = await getConfig(guildId);
    if (!cfg.logChannelId) return { skipped: 'No mod-log channel is set.' };
    const tell = cause => { if (report) reportLogFailure(guild, cfg.logChannelId, cause); }; // tells the server's staff, at most once a day
    let ch = guild.channels.cache.get(cfg.logChannelId);
    if (!ch) {
        // The cache can be empty for a moment after a reconnect, so ask Discord before giving up.
        let err = null; ch = await guild.channels.fetch(cfg.logChannelId).catch(e => { err = e; return null; });
        if (!ch) { const text = `the mod-log channel was not found: ${errorText(err)}`; logWarn(guildId, 'channel', text); tell(err?.code ? err : 'missing_channel'); return { error: text }; }
    }
    if (typeof ch.send !== 'function') { const text = 'the mod-log channel is not a text channel'; logWarn(guildId, 'type', text); tell('not_text'); return { error: text }; }
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try { return { message: await ch.send(payload) }; }
        catch (e) { lastError = e; if (!transient(e)) break; await sleep(LOG_RETRY_MS); }
    }
    const text = `could not post to the mod-log channel: ${errorText(lastError)}`; logWarn(guildId, `send:${lastError?.code ?? 'x'}`, text); tell(lastError);
    return { error: text };
}

// Posts one entry. Returns the sent message, or null when nothing was sent. `extra` can carry components.
async function logMod(guild, guildId, embed, extra = {}) {
    try { embed.setColor('#ff0000'); return (await deliverLog(guild, guildId, { embeds: [embed], ...extra })).message ?? null; }
    catch (e) { console.error('modlog: unexpected failure:', e?.message ?? e); return null; }
}

// One entry for a staff change to the bot's settings (a warning level, a reason, the sting channel, a protection setting).
function logChange(guild, guildId, moderator, area, change) {
    return logMod(guild, guildId, new EmbedBuilder().setColor('#ff0000').setTitle('Config Changed').setTimestamp()
        .addFields({ name: 'Area', value: String(area).slice(0, 100), inline: true }, { name: 'Moderator', value: `${moderator}`, inline: true }, { name: 'Change', value: String(change).slice(0, 1000) }));
}

// Why the mod-log channel would not work right now (empty when it looks fine). Shown in /config settings.
function logChannelProblems(guild, cfg) {
    if (!cfg.logChannelId) return [];
    const ch = guild.channels.cache.get(cfg.logChannelId), out = [];
    if (!ch) return ['The mod-log channel no longer exists or I cannot see it. Pick it again.'];
    const me = guild.members.me; if (!me) return out;
    const perms = me.permissionsIn(ch);
    if (!perms.has(PermissionFlagsBits.ViewChannel)) out.push('I cannot see the mod-log channel.');
    else if (!perms.has(PermissionFlagsBits.SendMessages)) out.push('I cannot send messages in the mod-log channel.');
    return out;
}

async function hasCommandPermission(interaction, guildId) { if (interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return true; const cfg = await getConfig(guildId); return cfg.accessRoleId ? interaction.member.roles.cache.has(cfg.accessRoleId) : false; }

function mentionEveryoneRisk(guild) {
    const risky = [];
    const everyoneRole = guild.roles.everyone;
    if (everyoneRole.permissions.has(PermissionFlagsBits.MentionEveryone)) risky.push('@everyone (default role)');
    for (const role of guild.roles.cache.values()) {
        if (role.id === guild.id || role.managed) continue;
        if (role.permissions.has(PermissionFlagsBits.Administrator)) continue; // admins are expected to have this
        if (role.permissions.has(PermissionFlagsBits.MentionEveryone)) risky.push(role.name);
    }
    return risky;
}

function mentionEveryoneWarningField(guild) {
    const risky = mentionEveryoneRisk(guild);
    if (!risky.length) return null;
    return {
        name: '⚠️ @everyone/@here Ping Risk',
        value: `**${risky.join(', ')}** can currently ping @everyone/@here in this server.\n` +
            `Scam images are removed instantly, but the **ping itself still goes through** before the message is deleted — everyone gets notified regardless.\n` +
            `Restrict **"Mention @everyone, @here, and All Roles"** to **Administrators or a trusted role only** to stop scammers abusing this.`
    };
}

function parseDuration(s) {
    s = s.trim();
    if (s.toLowerCase() === 'forever') return { days: 0, hours: 0, minutes: 0, seconds: 0, totalMs: null, isForever: true };
    // Natural shorthand: 1d, 2h, 30m, 90s, or combinations like 1d12h, 1h30m
    if (/^(\d+d)?(\d+h)?(\d+m)?(\d+s)?$/i.test(s) && /\d/.test(s)) {
        const m = s.match(/^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
        const days = parseInt(m[1] || 0), hours = parseInt(m[2] || 0), minutes = parseInt(m[3] || 0), seconds = parseInt(m[4] || 0);
        const totalMs = (days * 86400 + hours * 3600 + minutes * 60 + seconds) * 1000;
        return (totalMs <= 0 || totalMs > 365 * 86400 * 1000) ? null : { days, hours, minutes, seconds, totalMs, isForever: false };
    }
    const parts = s.split(':').map(p => { const n = parseInt(p.trim()); return (n < 0 || n > 9999) ? NaN : n; });
    if (parts.some(isNaN) || parts.length < 2 || parts.length > 4) return null;
    let days = 0, hours = 0, minutes = 0, seconds = 0;
    if (parts.length === 2) [minutes, seconds] = parts;
    else if (parts.length === 3) [hours, minutes, seconds] = parts;
    else [days, hours, minutes, seconds] = parts;
    const totalMs = (days * 86400 + hours * 3600 + minutes * 60 + seconds) * 1000;
    return (totalMs <= 0 || totalMs > 365 * 86400 * 1000) ? null : { days, hours, minutes, seconds, totalMs, isForever: false };
}

function formatDuration(d, h, m, s, isForever = false) { if (isForever) return 'Forever'; return [d && `${d}d`, h && `${h}h`, m && `${m}m`, s && `${s}s`].filter(Boolean).join(' ') || '0s'; }

// Fetch+bulkDelete messages in a channel matching optional userId and since timestamp. Returns count deleted.
// ── Deleting messages ──────────────────────────────────────────────────────
// Discord bulk-deletes only messages under 14 days old, refuses a whole batch if one message in it cannot be
// deleted, and gives no "messages by this user" lookup, so history has to be paged through. This helper:
//   - counts what Discord really deleted (not what it tried to),
//   - retries a refused batch one message at a time so one bad message does not block the rest,
//   - stops a channel on a permission error and records it,
//   - deletes messages older than 14 days one at a time, up to a shared budget (DELETE_OLD_MAX per run),
//   - stops at maxPages / a deadline and says so (stats.capped) instead of silently stopping.
// It returns the number deleted; pass `stats` (and a shared `budget`) to also get the details.
const MAX_AGE = 1_209_600_000; // 14 days, Discord's bulk delete limit
const isPermissionError = e => e?.code === 50013 || e?.code === 50001;
const isGone = e => e?.code === 10008; // Unknown Message: already deleted by someone else

async function deleteBatch(channel, batch, st) {
    // discord.js returns an EMPTY collection when exactly one message is deleted and it is not cached, although the delete worked,
    // so a sweep that removed one message from each of 20 channels reported 0. For one message a call that did not throw is a delete.
    try { const res = await channel.bulkDelete(batch, true); st.deleted += batch.length === 1 ? 1 : (res?.size ?? batch.length); return; }
    catch (e) { if (isPermissionError(e)) { st.failed += batch.length; st.error = e.message; throw e; } }
    for (const m of batch) { // the batch was refused as a whole, so go one by one
        try { await m.delete(); st.deleted++; }
        catch (e) { if (isGone(e)) continue; st.failed++; if (isPermissionError(e)) { st.error = e.message; throw e; } }
    }
}

async function bulkDeleteInRange(channel, { userId, since, maxCount = Infinity, maxPages = Infinity, deadline = Infinity, stats, budget } = {}) {
    const st = stats ?? {}, old = budget ?? { old: DELETE_OLD_MAX };
    for (const k of ['deleted', 'failed', 'tooOld', 'oldDeleted']) st[k] ??= 0;
    st.capped ??= false; st.error ??= null;
    const start = st.deleted; let lastId, pages = 0;
    try {
        while (true) {
            const fetched = await channel.messages.fetch({ limit: 100, ...(lastId ? { before: lastId } : {}) });
            if (!fetched.size) break;
            const now = Date.now(), fresh = [], aged = [];
            for (const m of fetched.values()) {
                if ((userId && m.author.id !== userId) || (since && m.createdTimestamp < since)) continue;
                (now - m.createdTimestamp < MAX_AGE ? fresh : aged).push(m);
            }
            let room = maxCount - (st.deleted - start);
            if (fresh.length && room > 0) await deleteBatch(channel, fresh.slice(0, room), st);
            room = maxCount - (st.deleted - start);
            for (const m of aged) {
                if (room <= 0) break;
                if (old.old <= 0) { st.tooOld++; continue; }
                old.old--;
                try { await m.delete(); st.deleted++; st.oldDeleted++; room--; }
                catch (e) { if (isGone(e)) continue; st.failed++; if (isPermissionError(e)) throw e; }
            }
            if (maxCount - (st.deleted - start) <= 0 || (since && fetched.last().createdTimestamp < since)) break;
            if (++pages >= maxPages || Date.now() > deadline) { st.capped = true; break; }
            lastId = fetched.last().id;
        }
    } catch (e) {
        st.error ??= e.message;
        console.error(`bulkDeleteInRange failed in channel ${channel.id}:`, e.message);
    }
    return st.deleted - start;
}

// Sweeps several channels at once (DELETE_CONCURRENCY at a time) and collects what happened.
async function purgeChannels(channels, { userId, since, maxPages = Infinity, deadline = Infinity, concurrency = DELETE_CONCURRENCY } = {}) {
    const list = [...channels], budget = { old: DELETE_OLD_MAX };
    const out = { deleted: 0, failed: 0, tooOld: 0, oldDeleted: 0, scanned: 0, affected: 0, capped: [], errors: [], skipped: [] };
    let next = 0;
    const worker = async () => {
        while (next < list.length) {
            const ch = list[next++];
            if (Date.now() > deadline) { out.skipped.push(ch); continue; }
            const st = {}; out.scanned++;
            await bulkDeleteInRange(ch, { userId, since, maxPages, deadline, stats: st, budget });
            out.deleted += st.deleted; out.failed += st.failed; out.tooOld += st.tooOld; out.oldDeleted += st.oldDeleted;
            if (st.deleted > 0) out.affected++;
            if (st.capped) out.capped.push(ch);
            if (st.error) out.errors.push(ch);
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker));
    return out;
}

// Plain-language lines about anything that did not go perfectly. `command` is what a moderator can run to finish.
function purgeNotes(out, command = null) {
    const names = chs => { const shown = chs.slice(0, 5).map(c => `<#${c.id}>`).join(', '); return chs.length > 5 ? `${shown} and ${chs.length - 5} more` : shown; };
    const notes = [];
    if (out.errors.length) notes.push(`Could not delete in ${names(out.errors)} (missing permissions).`);
    if (out.failed) notes.push(`${out.failed} message${out.failed === 1 ? '' : 's'} could not be deleted.`);
    if (out.capped.length) notes.push(`The scan limit was reached in ${names(out.capped)}, so older messages there may remain.`);
    if (out.skipped.length) notes.push(`${out.skipped.length} channel${out.skipped.length === 1 ? ' was' : 's were'} not reached before the time limit.`);
    if (out.oldDeleted) notes.push(`${out.oldDeleted} message${out.oldDeleted === 1 ? '' : 's'} older than 14 days ${out.oldDeleted === 1 ? 'was' : 'were'} deleted one at a time.`);
    if (out.tooOld) notes.push(`${out.tooOld} message${out.tooOld === 1 ? '' : 's'} older than 14 days ${out.tooOld === 1 ? 'was' : 'were'} left (limit of ${DELETE_OLD_MAX} per run).`);
    if (command && (out.capped.length || out.skipped.length || out.tooOld)) notes.push(`To finish, run ${command}`);
    return notes;
}

module.exports = { bulkDeleteInRange, deliverLog, fetchAllBans, formatDuration, hasCommandPermission, logChange, logChannelProblems, logMod, memberOf, mentionEveryoneWarningField, parseDuration, purgeChannels, purgeNotes };
