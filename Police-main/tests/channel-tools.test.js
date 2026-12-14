// /channel lock, unlock and clear: the permission arithmetic, the archive, and the confirmation step.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { PermissionFlagsBits: P, ChannelType: CT } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const C = require(S + 'channels'); const { runChannel, handleChannelClick, flows } = require(S + 'commands/channel');
const { getStingConfig, updateStingConfig } = require(S + 'honeypot/config'); const handler = require(S + 'component-handlers/channel');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const BITS = C.LOCK_BITS, SEND = P.SendMessages;
const ALLPERMS = new Set([P.ManageChannels, P.ManageRoles, P.ManageGuild, P.ViewChannel, P.SendMessages]);
const ov = (id, type, allow = 0n, deny = 0n) => ({ id, type, allow: { bitfield: allow }, deny: { bitfield: deny } });
const snap = ch => [...ch.permissionOverwrites.cache.values()].map(o => `${o.id}/${o.type}/${o.allow.bitfield}/${o.deny.bitfield}`).sort().join('|');
const entry = (ch, id) => { const o = ch.permissionOverwrites.cache.get(id); return o && { id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }; };
const admin = { permissions: { has: () => true }, roles: { cache: new Map() } }, nobody = { permissions: { has: () => false }, roles: { cache: new Map() } };
let n = 0;
function world({ botPerms = ALLPERMS, access = 'staff' } = {}) {
  const gid = 'CH' + (++n), logs = [], guild = { id: gid, roles: { everyone: { id: gid }, cache: new Map(access ? [[access, { id: access }]] : []) }, rulesChannelId: null, publicUpdatesChannelId: null, systemChannelId: null, created: [], deleted: [], clones: [], sysSet: [],
    members: { me: { id: 'bot', permissions: { has: f => botPerms.has(f) } } }, channels: { cache: new Map(), create: async o => { const c = mk(o.name, o.type ?? CT.GuildCategory, []); c.parentId = null; guild.created.push(o); return c; } }, setSystemChannel: async c => { guild.sysSet.push(c.id); } };
  const log = { id: 'log', send: async p => { logs.push(j(p.embeds[0])); return { id: 'l' }; } }; guild.channels.cache.set('log', log);
  function mk(id, type, overwrites) {
    const ch = { id, name: id, type, guild, rawPosition: 3, parentId: null, sent: [], edits: [], deleted: false, toString: () => `<#${id}>`,
      permissionOverwrites: { cache: new Map(overwrites.map(o => [o.id, o])), set: async list => { ch.permissionOverwrites.cache = new Map(list.map(e => [e.id, ov(e.id, e.type, BigInt(e.allow), BigInt(e.deny))])); } },
      permissionsFor: () => ({ has: f => botPerms.has(f), bitfield: BITS | P.ManageRoles }),
      send: async p => { ch.sent.push(p); return { id: 'm' }; }, edit: async o => { ch.edits.push(o); if (o.name) ch.name = o.name; if (o.parent) ch.parentId = o.parent; if (o.permissionOverwrites) ch.permissionOverwrites.cache = new Map(o.permissionOverwrites.map(e => [e.id, ov(e.id, e.type, BigInt(e.allow), BigInt(e.deny))])); },
      delete: async () => { ch.deleted = true; guild.deleted.push(id); guild.channels.cache.delete(id); },
      clone: async opts => { guild.clones.push(opts); const c = mk(id + '-new', type, [...ch.permissionOverwrites.cache.values()]); c.name = ch.name; guild.channels.cache.set(c.id, c); return c; } };
    guild.channels.cache.set(id, ch); return ch;
  }
  db.configCache.set(gid, { logChannelId: 'log', ...(access ? { accessRoleId: access } : {}) });
  return { gid, guild, mk, logs };
}
const run = async (w, sub, opts = {}) => { const replies = []; const interaction = { id: 'I' + (++n), guild: w.guild, user: { id: 'mod', tag: 'mod#1', toString: () => '<@mod>' }, channel: opts.channel, deferred: false,
  options: { getSubcommand: () => sub, getChannel: () => opts.channel ?? null, getBoolean: () => opts.archive ?? null, getString: () => opts.reason ?? null }, deferReply: async () => { interaction.deferred = true; } };
  await runChannel({ interaction, guildId: w.gid, reply: async p => replies.push(typeof p === 'string' ? { content: p } : p) }); await new Promise(r => setTimeout(r, 5)); return replies.at(-1); };
const click = async (w, flowId, action, { user = { id: 'mod', tag: 'mod#1', toString: () => '<@mod>' }, member = admin } = {}) => { const calls = []; const i = { customId: `ch:${flowId}:${action}`, guild: w.guild, user, member, update: async p => calls.push(['update', p]), editReply: async p => calls.push(['edit', p]), reply: async p => calls.push(['reply', p]) }; await handleChannelClick(i); await new Promise(r => setTimeout(r, 5)); return calls; };
const title = p => j(p.embeds[0]).title, desc = p => j(p.embeds[0]).description, fv = (p, name) => j(p.embeds[0]).fields?.find(f => f.name === name)?.value;
(async () => {
  console.log('locking');
  let w = world(); let ch = w.mk('chat', CT.GuildText, [ov(w.gid, 0, 0n, P.ViewChannel), ov('helpers', 0, SEND | P.AddReactions | P.ViewChannel, 0n), ov('quiet', 0, 0n, SEND), ov('user1', 1, SEND, 0n), ov('lurkers', 0, P.ViewChannel, 0n)]);
  const before = snap(ch); let r = await C.lockChannel(ch, { by: 'mod#1', reason: 'raid' });
  ok('a lock succeeds and records what it touched', r.ok && r.accessRoleId === 'staff' && db.configCache.get(w.gid).channelLocks.chat.saved && db.configCache.get(w.gid).channelLocks.chat.by === 'mod#1');
  ok('@everyone can no longer send, react or use threads, and keeps its other settings', (entry(ch, w.gid).deny & BITS) === BITS && (entry(ch, w.gid).deny & P.ViewChannel) === P.ViewChannel && (entry(ch, w.gid).allow & BITS) === 0n);
  ok('a role that explicitly allowed sending is neutralised (it would beat the @everyone deny), but keeps its other allows', (entry(ch, 'helpers').allow & BITS) === 0n && (entry(ch, 'helpers').allow & P.ViewChannel) === P.ViewChannel);
  ok('a member with an explicit allow is neutralised too', (entry(ch, 'user1').allow & BITS) === 0n);
  ok('roles that never allowed sending are left exactly alone', entry(ch, 'lurkers').allow === P.ViewChannel && entry(ch, 'quiet').deny === SEND);
  ok('the access role and the bot get an explicit allow so they can still write', (entry(ch, 'staff').allow & SEND) === SEND && (entry(ch, 'bot').allow & SEND) === SEND && entry(ch, 'staff').type === 0 && entry(ch, 'bot').type === 1);
  ok('locking an already locked channel is refused and points at unlock', /already locked/.test((await C.lockChannel(ch, { by: 'x' })).error));
  r = await C.unlockChannel(ch, { by: 'mod#1' });
  ok('unlock puts every overwrite back exactly as it was, and removes the ones the lock added', r.ok && snap(ch) === before && !entry(ch, 'staff') && !entry(ch, 'bot'));
  ok('the saved record is gone afterwards', !db.configCache.get(w.gid).channelLocks?.chat);
  ok('unlocking a channel that is not locked says so', /not locked/.test((await C.unlockChannel(ch, { by: 'x' })).error));
  w = world({ access: null }); ch = w.mk('chat', CT.GuildText, []); r = await C.lockChannel(ch, { by: 'm' });
  ok('with no access role set only the bot keeps an allow (so only administrators can write)', r.ok && r.accessRoleId === null && !entry(ch, 'staff') && (entry(ch, 'bot').allow & SEND) === SEND && (entry(ch, w.gid).deny & SEND) === SEND);
  await C.unlockChannel(ch, { by: 'm' }); ok('and unlock leaves a clean channel', ch.permissionOverwrites.cache.size === 0);
  w = world(); ch = w.mk('chat', CT.GuildText, []); await C.lockChannel(ch, { by: 'm' }); delete db.configCache.get(w.gid).channelLocks; r = await C.unlockChannel(ch, { by: 'm' });
  ok('if the saved record was lost, unlock still removes what a lock adds', r.ok && !r.record && ch.permissionOverwrites.cache.size === 0);
  w = world(); ch = w.mk('chat', CT.GuildText, []); await updateStingConfig(w.gid, { enabled: true, channelId: 'chat' });
  ok('the Sting Operation channel cannot be locked', /trap channel/.test((await C.lockChannel(ch, { by: 'm' })).error));
  w = world({ botPerms: new Set([P.ManageChannels]) }); ch = w.mk('chat', CT.GuildText, []);
  ok('without Manage Roles it explains instead of failing', /Manage Roles/.test((await C.lockChannel(ch, { by: 'm' })).error) && /Manage Roles/.test((await C.unlockChannel(ch, { by: 'm' })).error));
  w = world(); ok('a forum or voice channel cannot be locked', /text and announcement/.test((await C.lockChannel(w.mk('f', CT.GuildForum, []), { by: 'm' })).error) && /text and announcement/.test((await C.lockChannel(w.mk('v', CT.GuildVoice, []), { by: 'm' })).error));
  w = world(); ch = w.mk('news', CT.GuildAnnouncement, []); ok('an announcement channel can', (await C.lockChannel(ch, { by: 'm' })).ok);

  console.log('/channel lock and unlock');
  w = world(); ch = w.mk('chat', CT.GuildText, []); let rep = await run(w, 'lock', { channel: ch, reason: 'cooling off' });
  ok('the reply says who can write and how to undo it', /locked/.test(rep.content) && /<@&staff> and administrators/.test(rep.content) && /unlock/.test(rep.content));
  ok('a notice is posted in the channel with the reason', title(ch.sent[0]) === '🔒 Channel locked' && /cooling off/.test(desc(ch.sent[0])));
  ok('the mod log has a red Channel Locked entry with the moderator and reason', w.logs.some(e => e.title === 'Channel Locked' && e.color === 0xff0000 && e.fields.some(f => f.name === 'Moderator' && f.value === '<@mod>') && e.fields.some(f => f.name === 'Reason' && f.value === 'cooling off')));
  rep = await run(w, 'lock', { channel: ch }); ok('locking twice is refused in the reply', /already locked/.test(rep.content));
  rep = await run(w, 'unlock', { channel: ch }); ok('unlock restores it, posts a notice and logs it', /unlocked/.test(rep.content) && title(ch.sent.at(-1)) === '🔓 Channel unlocked' && w.logs.some(e => e.title === 'Channel Unlocked'));
  w = world({ access: null }); ch = w.mk('chat', CT.GuildText, []); rep = await run(w, 'lock', { channel: ch }); ok('with no access role the reply says administrators only', /Only administrators/.test(rep.content));
  rep = await run(w, 'lock', { channel: w.mk('v', CT.GuildVoice, []) }); ok('a voice channel is refused politely', /❌/.test(rep.content));

  console.log('clear: deleting the old channel');
  w = world(); ch = w.mk('general', CT.GuildText, [ov(w.gid, 0, 0n, P.SendMessages)]); ch.topic = 'hello';
  r = await C.clearChannel(ch, { by: 'mod#1', archive: false, reason: 'fresh start' });
  ok('a new channel is cloned with the reason, and the old one is deleted', r.channel.id === 'general-new' && ch.deleted && w.guild.clones[0].reason.includes('fresh start') && !r.archived);
  ok('the new channel has the same permission overwrites', snap(r.channel) === snap(ch));
  w = world(); ch = w.mk('forum', CT.GuildForum, []); Object.assign(ch, { defaultAutoArchiveDuration: 1440, defaultThreadRateLimitPerUser: 5, defaultSortOrder: 1, defaultForumLayout: 2, defaultReactionEmoji: { id: null, name: '👍' }, availableTags: [{ name: 'Bug', moderated: true, emoji: { id: null, name: '🐛' } }, { name: 'Idea', moderated: false, emoji: null }] });
  await C.clearChannel(ch, { by: 'm', archive: false }); const o = w.guild.clones[0];
  ok('forum and thread settings that discord.js clone() skips are copied explicitly', o.defaultAutoArchiveDuration === 1440 && o.defaultThreadRateLimitPerUser === 5 && o.defaultSortOrder === 1 && o.defaultForumLayout === 2 && o.defaultReactionEmoji.name === '👍' && o.availableTags.length === 2 && o.availableTags[0].name === 'Bug' && o.availableTags[0].moderated === true && o.availableTags[1].emoji === undefined);
  w = world(); ch = w.mk('log2', CT.GuildText, []); db.configCache.get(w.gid).logChannelId = 'log2'; r = await C.clearChannel(ch, { by: 'm', archive: false });
  ok('clearing the mod-log channel points the log at the new one', db.configCache.get(w.gid).logChannelId === 'log2-new' && r.notes.some(x => /mod-log/.test(x)));
  w = world(); ch = w.mk('trap', CT.GuildText, []); await updateStingConfig(w.gid, { enabled: true, channelId: 'trap', warningMessageId: 'old' }); r = await C.clearChannel(ch, { by: 'm', archive: false });
  ok('clearing the Sting channel moves the trap to the new one and posts the warning again', (await getStingConfig(w.gid)).channelId === 'trap-new' && r.notes.some(x => /Sting/.test(x)) && w.guild.channels.cache.get('trap-new').sent.length >= 1);
  w = world(); ch = w.mk('locked', CT.GuildText, []); await C.lockChannel(ch, { by: 'm' }); r = await C.clearChannel(ch, { by: 'm', archive: false });
  ok('a locked channel stays locked after clearing, and the record follows it', !db.configCache.get(w.gid).channelLocks.locked && !!db.configCache.get(w.gid).channelLocks['locked-new'] && r.notes.some(x => /lock/.test(x)));
  w = world(); ch = w.mk('sys', CT.GuildText, []); w.guild.systemChannelId = 'sys'; r = await C.clearChannel(ch, { by: 'm', archive: false });
  ok('the system messages channel is re-pointed when I can manage the server', w.guild.sysSet[0] === 'sys-new');
  w = world({ botPerms: new Set([P.ManageChannels, P.ManageRoles]) }); ch = w.mk('sys', CT.GuildText, []); w.guild.systemChannelId = 'sys'; r = await C.clearChannel(ch, { by: 'm', archive: false });
  ok('without Manage Server it says so instead', w.guild.sysSet.length === 0 && r.notes.some(x => /Server Settings/.test(x)));

  console.log('clear: archiving');
  w = world(); ch = w.mk('general', CT.GuildText, [ov(w.gid, 0, 0n, 0n), ov('helpers', 0, SEND, 0n)]); r = await C.clearChannel(ch, { by: 'mod#1', archive: true });
  const ed = ch.edits[0];
  ok('the old channel is renamed, moved into a new Archived category and not deleted', r.archived && !ch.deleted && ed.name === 'archived-general' && ed.parent === r.category.id && ed.lockPermissions === false && w.guild.created[0].name === 'Archived' && w.guild.created[0].type === CT.GuildCategory);
  ok('and locked read-only for everyone, the access role included', (entry(ch, w.gid).deny & BITS) === BITS && (entry(ch, 'helpers').allow & BITS) === 0n && !entry(ch, 'staff') && !entry(ch, 'bot'));
  w = world(); const cat = w.mk('cat1', CT.GuildCategory, []); cat.name = 'Archived'; ch = w.mk('a', CT.GuildText, []); r = await C.clearChannel(ch, { by: 'm', archive: true });
  ok('an existing Archived category is reused', r.category.id === 'cat1' && w.guild.created.length === 0 && ch.parentId === 'cat1');
  w = world(); const full = w.mk('cat1', CT.GuildCategory, []); full.name = 'Archived'; for (let k = 0; k < 50; k++) w.mk('x' + k, CT.GuildText, []).parentId = 'cat1'; ch = w.mk('a', CT.GuildText, []); r = await C.clearChannel(ch, { by: 'm', archive: true });
  ok('a full category (50 channels) gets a second one, "Archived 2"', w.guild.created[0].name === 'Archived 2' && ch.parentId !== 'cat1');
  w = world(); ch = w.mk('a', CT.GuildText, []); ch.edit = async () => { throw new Error('limit'); }; r = await C.clearChannel(ch, { by: 'm', archive: true });
  ok('if archiving fails the new channel still exists and the result says what happened', r.channel && !r.archived && r.notes.some(x => /could not be archived/.test(x)));

  console.log('clear: refusals');
  w = world(); ch = w.mk('rules', CT.GuildText, []); w.guild.rulesChannelId = 'rules'; ok('the Rules channel is refused (Discord will not delete it)', /Rules channel/.test((await C.clearChannel(ch, { by: 'm' })).error) && w.guild.clones.length === 0);
  ch = w.mk('upd', CT.GuildText, []); w.guild.publicUpdatesChannelId = 'upd'; ok('and the Community updates channel', /Community updates/.test((await C.clearChannel(ch, { by: 'm' })).error));
  ok('a voice channel is refused', /text, announcement and forum/.test((await C.clearChannel(w.mk('v', CT.GuildVoice, []), { by: 'm' })).error));
  w = world({ botPerms: new Set([P.ViewChannel]) }); ok('without Manage Channels it explains and creates nothing', /Manage Channels/.test((await C.clearChannel(w.mk('a', CT.GuildText, []), { by: 'm' })).error) && w.guild.clones.length === 0);
  w = world({ botPerms: new Set([P.ManageChannels]) }); ok('archiving without Manage Roles explains', /Manage Roles/.test((await C.clearChannel(w.mk('a', CT.GuildText, []), { by: 'm', archive: true })).error));

  console.log('/channel clear: the confirmation');
  w = world(); ch = w.mk('general', CT.GuildText, []); rep = await run(w, 'clear', { channel: ch, reason: 'new season' });
  const ids = rep.components[0].toJSON().components.map(c => c.custom_id), flowId = ids[0].split(':')[1];
  ok('nothing happens yet: a confirmation with Clear and Cancel buttons, ephemeral', title(rep) === '🧹 Clear channel?' && ids.length === 2 && ids[0].endsWith(':go') && ids[1].endsWith(':cancel') && rep.flags.includes(64) && !ch.deleted && w.guild.clones.length === 0);
  ok('it spells out the permanent deletion and mentions archive', /permanently deleted/.test(fv(rep, 'The old channel will be deleted')) && /archive:true/.test(fv(rep, 'The old channel will be deleted')) && fv(rep, 'Reason') === 'new season');
  ok('custom ids fit Discord\'s limit and are claimed by the handler', ids.every(x => x.length <= 100) && handler.matches({ customId: ids[0] }) && !handler.matches({ customId: 'wz:1:home' }));
  let c = await click(w, flowId, 'go', { user: { id: 'other' } }); ok('someone else cannot confirm it', c[0][0] === 'reply' && /not your/.test(c[0][1].content) && !ch.deleted);
  c = await click(w, flowId, 'go', { member: nobody }); ok('losing the permission in between is refused', /No permission/.test(c[0][1].content) && !ch.deleted && flows.has(flowId));
  c = await click(w, flowId, 'cancel'); ok('Cancel changes nothing and ends the flow', /Cancelled/.test(desc(c[0][1])) && !ch.deleted && !flows.has(flowId));
  rep = await run(w, 'clear', { channel: ch, archive: true }); const fid2 = rep.components[0].toJSON().components[0].custom_id.split(':')[1];
  ok('with archive the confirmation says the old channel is kept, not deleted', /Kept, renamed/.test(fv(rep, 'The old channel')) && /Clear and archive/.test(rep.components[0].toJSON().components[0].label));
  c = await click(w, fid2, 'go'); const last = c.at(-1)[1];
  ok('confirming archives the old channel and reports both', c[0][0] === 'update' && title(last) === '✅ Channel cleared' && /general-new/.test(fv(last, 'New channel')) && /Archived/.test(fv(last, 'Old channel')) && ch.name === 'archived-general');
  ok('the new channel gets a short note pointing at the archive', w.guild.channels.cache.get('general-new').sent.length === 1 && /archived/.test(desc(w.guild.channels.cache.get('general-new').sent[0])));
  ok('the clear is logged with new and old channel and the moderator', w.logs.some(e => e.title === 'Channel Cleared' && e.fields.some(f => f.name === 'Moderator' && f.value === '<@mod>') && e.fields.some(f => f.name === 'Old channel' && /Archived/.test(f.value))));
  c = await click(w, fid2, 'go'); ok('a second click on the same confirmation is told it expired and does nothing more', /expired/.test(desc(c[0][1])) && w.guild.clones.length === 1);
  rep = await run(w, 'clear', { channel: w.mk('temp', CT.GuildText, []) }); const fid3 = rep.components[0].toJSON().components[0].custom_id.split(':')[1]; flows.get(fid3).at = Date.now() - 3600e3;
  c = await click(w, fid3, 'go'); ok('an old confirmation expires', /expired/.test(desc(c[0][1])));
  rep = await run(w, 'clear', { channel: w.mk('gone', CT.GuildText, []) }); const fid4 = rep.components[0].toJSON().components[0].custom_id.split(':')[1]; w.guild.channels.cache.delete('gone');
  c = await click(w, fid4, 'go'); ok('a channel deleted in between is reported', /no longer exists/.test(desc(c[0][1])));
  w = world(); ch = w.mk('trap', CT.GuildText, []); await updateStingConfig(w.gid, { enabled: true, channelId: 'trap' }); db.configCache.get(w.gid).logChannelId = 'log'; rep = await run(w, 'clear', { channel: ch });
  ok('the confirmation warns when the channel is the Sting channel', /Sting Operation channel/.test(fv(rep, 'This channel is also')));
  w = world(); rep = await run(w, 'clear', { channel: w.mk('rules', CT.GuildText, []) }); w.guild.rulesChannelId = 'rules'; rep = await run(w, 'clear', { channel: w.guild.channels.cache.get('rules') }); ok('the Rules channel is refused before any confirmation', /Rules channel/.test(rep.content));
  w = world({ botPerms: new Set([P.ViewChannel]) }); rep = await run(w, 'clear', { channel: w.mk('a', CT.GuildText, []) }); ok('and a missing Manage Channels permission before any confirmation', /Manage Channels/.test(rep.content));
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
