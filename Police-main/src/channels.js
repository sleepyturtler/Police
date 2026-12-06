// Channel tools: lock, unlock, and "clear" (recreate a channel with the same settings, deleting or archiving the old one).
// The commands in commands/channel.js are thin wrappers around these functions.
//
// Locking works on permission overwrites. A channel stops accepting messages from a role only when its @everyone overwrite
// denies sending AND no other role or member overwrite explicitly allows it (an explicit allow beats the @everyone deny), so a
// lock denies @everyone, neutralises every other explicit allow, and gives the access role and the bot an explicit allow.
// The original state of everything it touched is saved in cfg.channelLocks[channelId], so unlock restores it exactly.
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { cmd } = require('./mentions');
const { ARCHIVE_CATEGORY_NAME } = require('./constants');
const { getConfig, saveConfig } = require('./db');
const { getStingConfig, refreshWarning, updateStingConfig } = require('./honeypot/config');

// What a lock takes away from everyone else: writing, reacting and starting or writing in threads.
const LOCK_BITS = P.SendMessages | P.AddReactions | P.SendMessagesInThreads | P.CreatePublicThreads | P.CreatePrivateThreads;
const CLEARABLE = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum];
const LOCKABLE = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const CATEGORY_LIMIT = 50; // Discord's cap on channels in one category

const bits = v => BigInt(v ?? 0);
const toList = channel => [...channel.permissionOverwrites.cache.values()].map(o => ({ id: o.id, type: o.type, allow: bits(o.allow?.bitfield ?? o.allow), deny: bits(o.deny?.bitfield ?? o.deny) }));
const entryOf = (list, id, type) => { let e = list.find(x => x.id === id); if (!e) { e = { id, type, allow: 0n, deny: 0n, added: true }; list.push(e); } return e; };
const lockedRecord = (cfg, channelId) => cfg.channelLocks?.[channelId] ?? null;
const clip = (s, n) => String(s).slice(0, n);

// Returns the overwrite list that locks the channel, plus what each touched entry looked like before ({ id: { type, allow, deny, existed } }).
// `allowIds` are the roles and members that keep the right to write; `grantable` is the part of LOCK_BITS the bot may hand out.
function buildLock(channel, { everyoneId, allowIds = [], grantable = LOCK_BITS }) {
    const list = toList(channel), saved = {};
    const touch = (id, type) => { const e = entryOf(list, id, type); if (!(id in saved)) saved[id] = { type, allow: String(e.added ? 0n : e.allow), deny: String(e.added ? 0n : e.deny), existed: !e.added }; return e; };
    const ev = touch(everyoneId, 0); ev.deny |= LOCK_BITS; ev.allow &= ~LOCK_BITS;
    for (const e of [...list]) { if (e.id === everyoneId || allowIds.some(a => a.id === e.id) || !(e.allow & LOCK_BITS)) continue; touch(e.id, e.type); e.allow &= ~LOCK_BITS; }
    for (const a of allowIds) { const e = touch(a.id, a.type); e.allow |= grantable; e.deny &= ~LOCK_BITS; }
    return { list, saved };
}
const forDiscord = list => list.map(e => ({ id: e.id, type: e.type, allow: e.allow, deny: e.deny }));

// Locks a channel for everyone but the access role (when one is set) and the bot. Administrators are never affected.
async function lockChannel(channel, { by, reason }) {
    const guild = channel.guild, cfg = await getConfig(guild.id), me = guild.members.me;
    if (!LOCKABLE.includes(channel.type)) return { error: 'Only text and announcement channels can be locked.' };
    if (lockedRecord(cfg, channel.id)) return { error: `${channel} is already locked. Use ${cmd('channel unlock')} to open it again.` };
    if ((await getStingConfig(guild.id)).channelId === channel.id) return { error: `${channel} is the Sting Operation trap channel, and locking it would break the trap.` };
    const mine = channel.permissionsFor(me);
    if (!mine?.has(P.ManageRoles)) return { error: `I need the "Manage Roles" permission in ${channel} to change who can write there.` };
    const allowIds = [{ id: me.id, type: 1 }]; if (cfg.accessRoleId && guild.roles.cache.has(cfg.accessRoleId)) allowIds.push({ id: cfg.accessRoleId, type: 0 });
    const grantable = bits(mine.bitfield) & LOCK_BITS, { list, saved } = buildLock(channel, { everyoneId: guild.id, allowIds, grantable });
    await channel.permissionOverwrites.set(forDiscord(list), `Channel locked by ${by}${reason ? `: ${reason}` : ''}`);
    cfg.channelLocks = { ...(cfg.channelLocks ?? {}), [channel.id]: { by, at: Date.now(), reason: reason || null, saved } };
    saveConfig(guild.id, cfg);
    return { ok: true, accessRoleId: cfg.accessRoleId && guild.roles.cache.has(cfg.accessRoleId) ? cfg.accessRoleId : null, touched: Object.keys(saved).length };
}

// Puts back exactly what the lock changed. Without a saved record (the config was lost) it just removes what a lock adds.
async function unlockChannel(channel, { by }) {
    const guild = channel.guild, cfg = await getConfig(guild.id), rec = lockedRecord(cfg, channel.id), me = guild.members.me;
    if (!LOCKABLE.includes(channel.type)) return { error: 'Only text and announcement channels can be locked.' };
    if (!channel.permissionsFor(me)?.has(P.ManageRoles)) return { error: `I need the "Manage Roles" permission in ${channel} to change who can write there.` };
    const list = toList(channel);
    const saved = rec?.saved ?? { [guild.id]: { type: 0, allow: '0', deny: '0', existed: true }, [me.id]: { type: 1, allow: '0', deny: '0', existed: false }, ...(cfg.accessRoleId ? { [cfg.accessRoleId]: { type: 0, allow: '0', deny: '0', existed: false } } : {}) };
    if (!rec && !list.some(e => e.id === guild.id && (e.deny & P.SendMessages))) return { error: `${channel} is not locked.` };
    for (const [id, was] of Object.entries(saved)) {
        const e = list.find(x => x.id === id); if (!e) continue;
        e.allow = (e.allow & ~LOCK_BITS) | (bits(was.allow) & LOCK_BITS); e.deny = (e.deny & ~LOCK_BITS) | (bits(was.deny) & LOCK_BITS);
    }
    // An entry the lock created, or any emptied entry when there is no record to say it existed before, is removed rather than left blank.
    const kept = list.filter(e => !(saved[e.id] && (!saved[e.id].existed || !rec) && e.allow === 0n && e.deny === 0n));
    await channel.permissionOverwrites.set(forDiscord(kept), `Channel unlocked by ${by}`);
    if (cfg.channelLocks) { delete cfg.channelLocks[channel.id]; saveConfig(guild.id, cfg); }
    return { ok: true, record: rec };
}

// Why this channel cannot be cleared (empty string when it can).
function clearBlocker(channel) {
    const guild = channel.guild;
    if (!CLEARABLE.includes(channel.type)) return 'Only text, announcement and forum channels can be cleared.';
    if (guild.rulesChannelId === channel.id) return `${channel} is the Rules channel of a Community server, and Discord does not allow it to be deleted.`;
    if (guild.publicUpdatesChannelId === channel.id) return `${channel} is the Community updates channel, and Discord does not allow it to be deleted.`;
    return '';
}

// A copy of the channel with the same settings. discord.js's clone() skips the thread and forum settings, so they are copied here.
async function cloneChannel(channel, reason) {
    const extra = {};
    for (const k of ['defaultAutoArchiveDuration', 'defaultThreadRateLimitPerUser']) if (channel[k] != null) extra[k] = channel[k];
    if (channel.type === ChannelType.GuildForum) {
        if (channel.availableTags?.length) extra.availableTags = channel.availableTags.map(t => ({ name: t.name, moderated: t.moderated, emoji: t.emoji ?? undefined }));
        if (channel.defaultReactionEmoji) extra.defaultReactionEmoji = channel.defaultReactionEmoji;
        for (const k of ['defaultSortOrder', 'defaultForumLayout']) if (channel[k] != null) extra[k] = channel[k];
    }
    return channel.clone({ reason, ...extra });
}

// The Archived category with room left, created when there is none (or "Archived 2" and so on when the last one is full).
async function archiveCategory(guild, reason) {
    const base = ARCHIVE_CATEGORY_NAME, cats = [...guild.channels.cache.values()].filter(c => c.type === ChannelType.GuildCategory && (c.name === base || c.name.startsWith(`${base} `)));
    const room = c => [...guild.channels.cache.values()].filter(x => x.parentId === c.id).length < CATEGORY_LIMIT;
    return cats.find(room) ?? guild.channels.create({ name: cats.length ? `${base} ${cats.length + 1}` : base, type: ChannelType.GuildCategory, reason });
}

// Moves the old channel into the archive, read-only for everyone but administrators (the access role included).
async function archiveChannel(channel, { by }) {
    const guild = channel.guild, reason = `Archived by ${by}`, cat = await archiveCategory(guild, reason);
    const { list } = buildLock(channel, { everyoneId: guild.id, allowIds: [] });
    await channel.edit({ name: clip(`archived-${channel.name}`, 100), parent: cat.id, lockPermissions: false, permissionOverwrites: forDiscord(list), reason });
    return cat;
}

// Everything that has to follow when a channel is replaced: the settings that name it by id.
async function repoint(guild, oldCh, newCh, notes) {
    const cfg = await getConfig(guild.id); let changed = false;
    if (cfg.logChannelId === oldCh.id) { cfg.logChannelId = newCh.id; changed = true; notes.push('the mod-log channel now points here'); }
    if (cfg.channelLocks?.[oldCh.id]) { cfg.channelLocks[newCh.id] = cfg.channelLocks[oldCh.id]; delete cfg.channelLocks[oldCh.id]; changed = true; notes.push('the lock was carried over'); }
    if (changed) saveConfig(guild.id, cfg);
    const st = await getStingConfig(guild.id);
    if (st.channelId === oldCh.id) {
        const next = await updateStingConfig(guild.id, { channelId: newCh.id, warningMessageId: null });
        const id = next.warningMessage ? await refreshWarning(newCh, next).catch(() => null) : null; if (id) await updateStingConfig(guild.id, { warningMessageId: id });
        notes.push('the Sting Operation channel now points here');
    }
    if (guild.systemChannelId === oldCh.id) {
        if (guild.members.me.permissions.has(P.ManageGuild)) { await guild.setSystemChannel(newCh).then(() => notes.push('the system messages channel now points here')).catch(() => notes.push('the system messages channel still points at the old one (set it again in Server Settings)')); }
        else notes.push('the system messages channel still points at the old one (set it again in Server Settings)');
    }
}

// Recreates the channel and deletes or archives the old one. Returns { error } or { channel, archived, category, notes }.
async function clearChannel(channel, { by, archive, reason }) {
    const guild = channel.guild, me = guild.members.me, why = clearBlocker(channel);
    if (why) return { error: why };
    if (!me.permissions.has(P.ManageChannels)) return { error: 'I need the "Manage Channels" permission to recreate a channel.' };
    if (archive && !channel.permissionsFor(me)?.has(P.ManageRoles)) return { error: `I need the "Manage Roles" permission in ${channel} to lock it for the archive.` };
    const note = reason ? `: ${reason}` : '', notes = [];
    const fresh = await cloneChannel(channel, `Channel cleared by ${by}${note}`);
    try { await repoint(guild, channel, fresh, notes); } catch (e) { console.error('clear repoint:', e.message); notes.push('some settings could not be moved to the new channel'); }
    let category = null;
    if (archive) { category = await archiveChannel(channel, { by }).catch(e => { notes.push(`the old channel could not be archived (${e.message})`); return null; }); }
    else await channel.delete(`Channel cleared by ${by}${note}`).catch(e => notes.push(`the old channel could not be deleted (${e.message})`));
    return { channel: fresh, archived: !!category, category, notes };
}

module.exports = { CLEARABLE, LOCKABLE, LOCK_BITS, archiveChannel, buildLock, clearBlocker, clearChannel, cloneChannel, lockChannel, lockedRecord, unlockChannel };
