// /kick with delete_messages (the same sweep as /ban give), and the member lookup fix.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { PermissionFlagsBits: P, EmbedBuilder } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
// runKick takes purgeChannels from helpers when it loads, so it is replaced before commands/moderation is required.
const H = require(S + 'helpers'); const purges = []; let purgeResult = { deleted: 0, failed: 0, tooOld: 0, capped: [], errors: [], skipped: [] }, purgeThrows = false;
H.purgeChannels = async (channels, o) => { if (purgeThrows) throw new Error('boom'); purges.push({ channels: [...channels].map(c => c.id), ...o }); return purgeResult; };
const { runKick } = require(S + 'commands/moderation'); const defs = require(S + 'commands/definitions');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const E = (c, t) => new EmbedBuilder().setColor(c).setTitle(t).setTimestamp();
let n = 0;
function world({ cached = true, perms = new Set([P.KickMembers, P.ManageMessages]), botPos = 10, memberPos = 5 } = {}) {
  const gid = 'K' + (++n), logs = [], kicked = [], dms = [];
  const member = { roles: { highest: { position: memberPos } }, kick: async r => { kicked.push(r); } };
  const mkCh = (id, manage = true) => ({ id, isTextBased: () => true, permissionsFor: () => ({ has: f => manage }), send: async () => ({ id: 'm' }) });
  const guild = { id: gid, name: 'G', members: { me: { permissions: { has: f => perms.has(f) }, roles: { highest: { position: botPos } } }, cache: new Map(cached ? [['u1', member]] : []), fetch: async id => { fetched.push(id); return member; } },
    channels: { cache: new Map([['a', mkCh('a')], ['b', mkCh('b')], ['nope', mkCh('nope', false)], ['log', { id: 'log', send: async p => { logs.push(j(p.embeds[0])); return { id: 'l' }; } }]]) } };
  guild.channels.cache.get('log').isTextBased = () => false; db.configCache.set(gid, { logChannelId: 'log' });
  return { gid, guild, member, kicked, logs, dms };
}
const fetched = [];
const kick = async (w, opts = {}) => { const replies = []; const user = { id: 'u1', tag: 'bad#1', toString: () => '<@u1>', send: async p => { w.dms.push(p); } };
  const interaction = { guild: w.guild, user: { id: 'mod', tag: 'mod#1', toString: () => '<@mod>' }, deferred: false, deferReply: async () => {}, options: { getUser: () => user, getString: k => opts[k] ?? (k === 'reason' ? 'spam' : null) } };
  await runKick({ interaction, guildId: w.gid, E, reply: async p => replies.push(typeof p === 'string' ? { content: p } : p) }); await new Promise(r => setTimeout(r, 5)); return replies.at(-1); };
const fv = (p, name) => j(p.embeds[0]).fields?.find(f => f.name === name)?.value;
(async () => {
  console.log('the option');
  const kickDef = defs.commandBuilders.map(c => c.toJSON()).find(c => c.name === 'kick'), banDef = defs.commandBuilders.map(c => c.toJSON()).find(c => c.name === 'ban').options[0].options.find(o => o.name === 'delete_messages');
  const opt = kickDef.options.find(o => o.name === 'delete_messages');
  ok('/kick has the same optional delete_messages string option as /ban give', opt && opt.type === 3 && !opt.required && opt.description.includes('X time') && banDef.type === 3 && kickDef.options.map(o => o.name).join() === 'user,reason,delete_messages');

  console.log('kicking');
  let w = world(); let r = await kick(w);
  ok('a plain kick still works and sweeps nothing', w.kicked.length === 1 && purges.length === 0 && j(r.embeds[0]).title === 'Member Kicked' && !fv(r, 'Messages Deleted'));
  purges.length = 0; purgeResult = { deleted: 14, failed: 0, tooOld: 0, capped: [], errors: [], skipped: [] }; w = world(); r = await kick(w, { delete_messages: '1:0:0' });
  ok('with delete_messages the user is kicked, then their messages are swept', w.kicked.length === 1 && purges.length === 1 && purges[0].userId === 'u1');
  ok('it covers exactly the channels where I can manage messages, and the last hour', purges[0].channels.join() === 'a,b' && Math.abs((Date.now() - purges[0].since) - 3600e3) < 5000 && Number.isFinite(purges[0].deadline));
  ok('the reply and the mod log both show how many were deleted and the window', /14 msgs in last/.test(fv(r, 'Messages Deleted')) && w.logs.some(e => e.title === 'Member Kicked' && e.fields.some(f => f.name === 'Messages Deleted' && /14 msgs/.test(f.value))));
  ok('a complete sweep has no "incomplete" note', !/could not be deleted/.test(fv(r, 'Messages Deleted')));
  purgeResult = { deleted: 3, failed: 0, tooOld: 2, capped: [], errors: [], skipped: [] }; r = await kick(world(), { delete_messages: '1:0:0' });
  ok('messages too old to delete make it say so and point at /messages delete', /some could not be deleted/.test(fv(r, 'Messages Deleted')) && /\/messages delete/.test(fv(r, 'Messages Deleted')));
  purgeResult = { deleted: 3, failed: 0, tooOld: 0, capped: [], errors: [], skipped: ['x'] }; r = await kick(world(), { delete_messages: '1:0:0' }); ok('skipped channels (time budget) count as incomplete', /some could not be deleted/.test(fv(r, 'Messages Deleted')));
  purgeResult = { deleted: 3, failed: 2, tooOld: 0, capped: [], errors: [], skipped: [] }; r = await kick(world(), { delete_messages: '1:0:0' }); ok('failed deletions count as incomplete', /some could not be deleted/.test(fv(r, 'Messages Deleted')));
  purgeThrows = true; w = world(); r = await kick(w, { delete_messages: '1:0:0' }); purgeThrows = false;
  ok('if the sweep itself crashes the kick still reports success, noting the sweep was incomplete', w.kicked.length === 1 && j(r.embeds[0]).title === 'Member Kicked' && /some could not be deleted/.test(fv(r, 'Messages Deleted')));
  purges.length = 0; w = world(); r = await kick(w, { delete_messages: 'soon' });
  ok('a bad delete_messages value is refused before anything happens', /Invalid delete_messages/.test(r.content) && w.kicked.length === 0 && purges.length === 0);
  w = world(); r = await kick(w, { delete_messages: 'forever' }); ok('"forever" is refused too', /Invalid delete_messages/.test(r.content) && w.kicked.length === 0);

  console.log('the member lookup');
  fetched.length = 0; w = world({ cached: false }); r = await kick(w);
  ok('a member missing from the capped cache is fetched from Discord and kicked', fetched.join() === 'u1' && w.kicked.length === 1 && j(r.embeds[0]).title === 'Member Kicked');
  fetched.length = 0; w = world({ cached: true }); await kick(w); ok('a cached member needs no fetch', fetched.length === 0);
  w = world({ cached: false }); w.guild.members.fetch = async () => { throw new Error('Unknown Member'); }; r = await kick(w); ok('someone really not in the server is still reported as such', /not in this server/.test(r.content) && w.kicked.length === 0);
  w = world({ perms: new Set([P.ManageMessages]) }); r = await kick(w); ok('without Kick Members it explains', /Kick Members/.test(r.content) && w.kicked.length === 0);
  w = world({ memberPos: 10 }); r = await kick(w, { delete_messages: '1:0:0' }); ok('a member above me is refused, and nothing is swept', /equal to or above mine/.test(r.content) && w.kicked.length === 0);
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
