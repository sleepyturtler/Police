// The mod log: it must never lose an entry silently, and every action must reach it.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
process.env.PORT = '0';
const assert = require('assert'); const { EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const H = require(S + 'helpers'); const W = require(S + 'warnings'); require(S + 'events');
const { runEscalation } = require(S + 'commands/config'); const { runNote } = require(S + 'commands/records');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const wait = ms => new Promise(r => setTimeout(r, ms));
const lv = roleId => ({ roleId, roleName: roleId, durationMs: 1e6, isForever: false, durationDisplay: '7d' });
const err = code => Object.assign(new Error('boom'), code === undefined ? {} : { code });
let n = 0; const embed = () => new EmbedBuilder().setColor('#00ff00').setTitle('T');
// A guild whose log channel behaves as scripted: sends is a list of outcomes (an error to throw, or anything else to succeed).
function guild({ cached = true, sends = [], fetchable = true, fetchError = err(10003), textBased = true } = {}) {
  const id = 'M' + (++n), got = [], calls = { send: 0, fetch: 0 };
  const ch = textBased ? { id: 'log', send: async p => { calls.send++; const o = sends.shift(); if (o instanceof Error) throw o; got.push(p); return { id: 'msg' + got.length }; } } : { id: 'log' };
  const g = { id, name: 'G', channels: { cache: new Map(cached ? [['log', ch]] : []), fetch: async () => { calls.fetch++; if (!fetchable) throw fetchError; g.channels.cache.set('log', ch); return ch; } }, roles: { cache: new Map() }, members: { me: null, fetch: async () => null } };
  db.configCache.set(id, { logChannelId: 'log', levels: { 1: lv('r1'), 2: lv('r2') }, escalation: { thresholds: {} } });
  return { g, id, got, calls };
}
const errors = []; const origErr = console.error; console.error = (...a) => { errors.push(a.join(' ')); };
(async () => {
  console.log('posting to the log channel');
  let t = guild(); let r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('a normal send resolves with the message', r.message?.id === 'msg1' && t.got.length === 1);
  t = guild(); db.configCache.set(t.id, {}); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('no log channel set: skipped, not an error, nothing sent', r.skipped && !r.error && t.calls.send === 0);
  t = guild({ cached: false }); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('a channel missing from the cache is fetched from Discord instead of being skipped', r.message && t.calls.fetch === 1 && t.got.length === 1);
  errors.length = 0; t = guild({ cached: false, fetchable: false }); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('a channel that is really gone is an error that says so, and is written to the console', /no longer exists/.test(r.error) && errors.some(e => /modlog:/.test(e) && new RegExp(t.id).test(e)));
  t = guild({ cached: false, fetchable: false, fetchError: err(50001) }); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('a channel I cannot see says Missing Access', /Missing Access/.test(r.error));
  errors.length = 0; t = guild({ sends: [err(50013)] }); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('missing permissions: one attempt (no pointless retry), a plain-words error, and a console line', t.calls.send === 1 && /Missing Permissions/.test(r.error) && errors.some(e => /Missing Permissions/.test(e)));
  t = guild({ sends: [err(undefined)] }); const t0 = Date.now(); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('a temporary failure is retried once and then succeeds', t.calls.send === 2 && r.message && Date.now() - t0 >= 1000);
  t = guild({ sends: [err(undefined), err(undefined)] }); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('two temporary failures in a row give up with an error', t.calls.send === 2 && r.error && !r.message);
  errors.length = 0; t = guild({ textBased: false }); r = await H.deliverLog(t.g, t.id, { content: 'hi' });
  ok('a log channel that cannot take messages is an error', /not a text channel/.test(r.error));
  errors.length = 0; t = guild({ sends: [err(50013), err(50013), err(50013)] });
  await H.deliverLog(t.g, t.id, { content: '1' }); await H.deliverLog(t.g, t.id, { content: '2' }); await H.deliverLog(t.g, t.id, { content: '3' });
  ok('the same failure is written to the console once, not once per entry', errors.filter(e => /Missing Permissions/.test(e)).length === 1);

  console.log('logMod');
  t = guild(); const m = await H.logMod(t.g, t.id, embed());
  ok('logMod returns the sent message, and every entry is red whatever the embed said', m?.id === 'msg1' && j(t.got[0].embeds[0]).color === 0xff0000);
  t = guild(); const comp = [{ type: 1, components: [] }]; await H.logMod(t.g, t.id, embed(), { components: comp });
  ok('extra options such as buttons are passed along', t.got[0].components === comp);
  t = guild({ sends: [err(50013)] }); ok('a failed send gives null, never an exception', (await H.logMod(t.g, t.id, embed())) === null);
  ok('even a broken guild object cannot make it throw', (await H.logMod(null, 'x', embed())) === null);
  t = guild(); db.configCache.set(t.id, {}); ok('no channel set gives null', (await H.logMod(t.g, t.id, embed())) === null && t.calls.send === 0);

  console.log('config changes');
  t = guild(); await H.logChange(t.g, t.id, { toString: () => '<@mod>' }, 'Reasons', 'x'.repeat(2000)); const e = j(t.got[0].embeds[0]);
  ok('logChange writes a red "Config Changed" entry with area, moderator and the change (cut to fit)', e.title === 'Config Changed' && e.color === 0xff0000 && e.fields.find(f => f.name === 'Area').value === 'Reasons' && e.fields.find(f => f.name === 'Moderator').value === '<@mod>' && e.fields.find(f => f.name === 'Change').value.length === 1000);

  console.log('log channel health');
  t = guild(); t.g.members.me = { permissionsIn: () => ({ has: () => true }) }; let cfg = await db.getConfig(t.id);
  ok('a working channel has no problems', H.logChannelProblems(t.g, cfg).length === 0);
  t.g.members.me = { permissionsIn: () => ({ has: f => f !== P.ViewChannel }) }; ok('not being able to see it is reported', /cannot see/.test(H.logChannelProblems(t.g, cfg)[0]));
  t.g.members.me = { permissionsIn: () => ({ has: f => f !== P.SendMessages }) }; ok('not being able to post is reported', /cannot send/.test(H.logChannelProblems(t.g, cfg)[0]));
  t.g.channels.cache.clear(); ok('a deleted channel is reported', /no longer exists/.test(H.logChannelProblems(t.g, cfg)[0]));
  ok('no channel set is not a problem', H.logChannelProblems(t.g, {}).length === 0);

  console.log('automatic actions that used to leave no trace');
  t = guild(); client.guilds.cache.set(t.id, t.g);
  const role = { id: 'r1', name: 'r1' }, member = { roles: { cache: new Map([['r1', role]]), remove: async () => {} }, user: { send: async () => {} } };
  t.g.roles.cache.set('r1', role); t.g.members.fetch = async () => member;
  db.activeWarnings.set(`${t.id}-u1-1-1`, { guildId: t.id, userId: 'u1', userTag: 'user#1', level: 1, levelName: 'Verbal', roleId: 'r1', issuedAt: 1 });
  await W.scheduleWarningRemoval(`${t.id}-u1-1-1`, t.id, 'u1', 'r1', Date.now() - 1, 'chan'); await wait(30);
  let ex = t.got.map(x => j(x.embeds[0])).find(x => x.title === 'Warning Expired');
  ok('a warning expiring is logged, with the user, the level name and what happened to the role', ex && ex.fields.find(f => f.name === 'Level').value === 'Verbal (Level 1)' && ex.fields.find(f => f.name === 'Role').value === 'Removed' && /user#1/.test(ex.fields.find(f => f.name === 'User').value));
  t = guild(); client.guilds.cache.set(t.id, t.g); t.g.roles.cache.set('r1', role); t.g.members.fetch = async () => ({ roles: { cache: new Map([['r1', role]]), remove: async () => { throw new Error('hierarchy'); } }, user: { send: async () => {} } });
  db.activeWarnings.set(`${t.id}-u1-1-1`, { guildId: t.id, userId: 'u1', userTag: 'user#1', level: 1, roleId: 'r1', issuedAt: 1 });
  await W.scheduleWarningRemoval(`${t.id}-u1-1-1`, t.id, 'u1', 'r1', Date.now() - 1, 'chan'); await wait(30);
  ex = t.got.map(x => j(x.embeds[0])).find(x => /Warning Expired/.test(x.title));
  ok('and when the role cannot be removed the entry says so, with a hint (and an old warning with no name shows just the number)', /Role Removal Failed/.test(ex.title) && /permissions and role order/.test(ex.fields.find(f => f.name === 'Role').value) && ex.fields.find(f => f.name === 'Level').value === 'Level 1');
  t = guild(); const added = []; const rejoiner = { id: 'u2', guild: t.g, user: { tag: 'back#1' }, toString: () => '<@u2>', roles: { add: async r => { added.push(r.id); } }, send: async () => {} };
  t.g.roles.cache.set('r1', role); db.activeWarnings.set(`${t.id}-u2-1-1`, { guildId: t.id, userId: 'u2', level: 1, roleId: 'r1' });
  client.emit('guildMemberAdd', rejoiner); await wait(30);
  const re = t.got.map(x => j(x.embeds[0])).find(x => x.title === 'Warning Reinstated');
  ok('a member rejoining with an active warning gets the role back, and that is logged', added[0] === 'r1' && re && /r1/.test(re.fields.find(f => f.name === 'Roles reapplied').value));
  t = guild(); rejoiner.guild = t.g; t.g.roles.cache.set('r1', role); db.activeWarnings.set(`${t.id}-u2-1-1`, { guildId: t.id, userId: 'u2', level: 1, roleId: 'r1' });
  rejoiner.roles.add = async () => { throw new Error('no'); }; client.emit('guildMemberAdd', rejoiner); await wait(30);
  ok('if the role cannot be given back the entry says so', /could be applied/.test(t.got.map(x => j(x.embeds[0])).find(x => x.title === 'Warning Reinstated').fields.find(f => f.name === 'Roles reapplied').value));
  db.activeWarnings.clear();

  console.log('staff actions that used to leave no trace');
  t = guild(); const rep = [];
  await runEscalation({ interaction: { guild: t.g, user: { toString: () => '<@mod>' }, options: { getSubcommand: () => 'set', getString: () => null, getInteger: k => ({ level: 1, threshold: 3 })[k] ?? null } }, guildId: t.id, reply: async p => rep.push(p) });
  await wait(20); ok('/escalation changes are logged', /Rule|3x/.test(rep[0]) && t.got.some(x => { const e = j(x.embeds[0]); return e.title === 'Config Changed' && e.fields.find(f => f.name === 'Area').value === 'Escalation'; }));
  t = guild(); const rep2 = [];
  await runNote({ interaction: { guild: t.g, user: { id: 'm', tag: 'mod#1', toString: () => '<@mod>' }, options: { getSubcommand: () => 'add', getUser: () => ({ id: 'u9', tag: 'n#1', toString: () => '<@u9>' }), getString: () => 'secret note text', getInteger: () => null } }, guildId: t.id, reply: async p => rep2.push(p) });
  await wait(20); const ne = t.got.map(x => j(x.embeds[0])).find(x => x.fields?.find(f => f.name === 'Area')?.value === 'Notes');
  ok('adding a note is logged, without putting the private note text in the log', ne && !/secret note text/.test(JSON.stringify(ne)));
  console.error = origErr;
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error = origErr; console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
