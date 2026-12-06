// Regression tests for the bugs found by the deep bug check. Each one fails against the code as it was before the fix.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
process.env.PORT = '0';
const assert = require('assert'), fs = require('fs'), path = require('path'); const { Collection, EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db');
const events = []; let delays = []; const sqlLog = [];
db.pool.query = async (sql, p = []) => {
  const tag = /INSERT INTO configs/.test(sql) ? 'cfg' : /INSERT INTO warnings/.test(sql) ? 'warn-save' : /DELETE FROM warnings/.test(sql) ? 'warn-del' : /SELECT data FROM configs/.test(sql) ? 'cfg-load' : /FROM scam_hashes/.test(sql) ? 'scam-load' : 'other';
  const id = tag === 'cfg' ? p[0] : tag === 'warn-save' ? p[0] : tag === 'warn-del' ? p[0] : ''; sqlLog.push({ tag, sql, p });
  if (['cfg', 'warn-save', 'warn-del'].includes(tag)) { events.push(`start ${tag} ${id}`); await wait(delays.shift() ?? 0); events.push(`done ${tag} ${id}`); }
  else if (tag === 'cfg-load') await wait(delays.shift() ?? 0);
  if (tag === 'scam-load') return { rows: db._scamRows ?? [], rowCount: (db._scamRows ?? []).length };
  return { rows: [], rowCount: 0 };
};
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const H = require(S + 'helpers'); const purges = []; let purgeResult = { deleted: 0, failed: 0, tooOld: 0, capped: [], errors: [], skipped: [] };
H.purgeChannels = async (channels, o) => { purges.push({ channels: [...channels].map(c => c.id), ...o }); return purgeResult; };
const W = require(S + 'warnings'); const { runBan, runTimeout } = require(S + 'commands/moderation'); const unbanHandler = require(S + 'component-handlers/moderation');
const store = require(S + 'scam/store'); const V = require(S + 'ui/v2'); const REV = require(S + 'scam/review'); const { buildWarnlistEmbed } = require(S + 'ui/embeds'); require(S + 'spam/detect');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const E = (c, t) => new EmbedBuilder().setColor(c).setTitle(t).setTimestamp();
(async () => {
  console.log('database: connection errors, write order, first load');
  ok('an idle connection error no longer stops the bot (the pool has an error listener)', db.pool.listenerCount('error') >= 1);
  { const err = console.error; let said = ''; console.error = (...a) => { said += a.join(' '); }; let threw = false; try { db.pool.emit('error', new Error('Connection terminated unexpectedly')); } catch { threw = true; } console.error = err; ok('emitting one is logged, not thrown', !threw && /idle connection failed/.test(said) && /Connection terminated/.test(said)); }
  events.length = 0; delays = [80, 0]; db.saveConfig('ord1', { v: 1 }); db.saveConfig('ord1', { v: 2 }); await wait(250);
  ok('two quick saves of the same config reach the database in order, never overlapping', events.join('|') === 'start cfg ord1|done cfg ord1|start cfg ord1|done cfg ord1' && sqlLog.filter(x => x.tag === 'cfg').at(-1).p[1] === '{"v":2}');
  events.length = 0; delays = [80, 0]; db.saveConfig('slowA', { v: 1 }); db.saveConfig('fastB', { v: 1 }); await wait(200);
  ok('different servers do not wait for each other', events.indexOf('done cfg fastB') < events.indexOf('done cfg slowA'));
  events.length = 0; delays = [80, 0]; db.activeWarnings.clear(); db.saveWarning('wk1', { guildId: 'g', userId: 'u' }); db.deleteWarning('wk1'); await wait(250);
  ok('a warning that is saved and then deleted is never resurrected by the older save finishing last', events.join('|') === 'start warn-save wk1|done warn-save wk1|start warn-del wk1|done warn-del wk1');
  const snapshot = { v: 1 }; delays = [0]; db.saveConfig('snap', snapshot); snapshot.v = 2; await wait(50);
  ok('what is written is the config as it was when it was saved', sqlLog.filter(x => x.tag === 'cfg' && x.p[0] === 'snap').at(-1).p[1] === '{"v":1}');
  db.configCache.delete('race1'); delays = [60]; const [c1, c2] = await Promise.all([db.getConfig('race1'), db.getConfig('race1')]); c1.changed = true;
  ok('two first requests for the same server share one object, so no change is lost', c1 === c2 && c2.changed === true);

  console.log('scam images load with their text after a restart');
  db._scamRows = [{ guild_id: 'sg1', id: 5, hash: 'h', phash: 'p', thumb: Buffer.alloc(1024), width: 10, height: 10, label: 'L', added_by: 'x', added_at: 1, ocr: 'claim your reward now at free gift' }];
  const n = await store.loadScamHashCache();
  ok('the startup loader selects the ocr column and keeps the text on the entry', n === 1 && store.scamHashCache.get('sg1')[0].ocr === 'claim your reward now at free gift' && /\bocr\b/.test(sqlLog.filter(x => x.tag === 'scam-load').at(-1).sql));
  ok('and the startup code uses that loader, not a column list of its own', /loadScamHashCache\(\)/.test(fs.readFileSync(SRC + 'events.js', 'utf8')) && !/SELECT guild_id, id, hash, phash/.test(fs.readFileSync(SRC + 'events.js', 'utf8')));

  console.log('the owner copy of a matched image shows its picture');
  const embed = REV.buildEmbed({ message: { id: '77', guild: { name: 'G', id: 'g' }, channel: { name: 'c', id: 'c' }, author: { tag: 'u#1', id: 'u' } }, att: { url: 'https://cdn/x.png' }, entry: { id: 1, label: 'L' }, isGlobal: false, via: 'full image', distance: 0, wasDeleted: true }, 'scam-77.png');
  const conv = V.toV2Payload({ embeds: [embed], files: [{ name: 'scam-77.png' }] });
  const gallery = JSON.stringify(conv.components.map(j)).match(/"type":12[^]*?"url":"([^"]+)"/);
  ok('the uploaded file is referenced by a media gallery (otherwise Discord would not show it)', gallery && gallery[1] === 'attachment://scam-77.png');
  ok('a normal web image still works', /"url":"https:\/\/cdn\/x\.png"/.test(JSON.stringify(V.toV2Payload({ embeds: [E('#5865F2', 'T').setImage('https://cdn/x.png')] }).components.map(j))));

  console.log('timed bans: an old timer never lifts a newer ban');
  const gid = 'BT1', unbans = []; const guild = { id: gid, name: 'G', bans: { fetch: async () => ({ user: { id: 'u1', tag: 'bad#1', send: async () => {} } }) }, members: { unban: async (id, r) => { unbans.push(id); }, me: { id: 'bot' }, cache: new Map(), fetch: async () => null }, channels: { cache: new Map() } };
  client.guilds.cache.set(gid, guild); db.configCache.set(gid, {});
  W.scheduleBanExpiry(gid, 'u1', 'bad#1', Date.now() + 80, 'first'); W.scheduleBanExpiry(gid, 'u1', 'bad#1', Date.now() + 500, 'second'); await wait(250);
  ok('banned for a short time, then banned for longer: the first timer does not unban early', unbans.length === 0 && W.banTimers.size === 1);
  await wait(450); ok('the later timer unbans at the right time', unbans.length === 1);
  W.scheduleBanExpiry(gid, 'u2', 'x#1', Date.now() + 3_600_000, 'r'); ok('cancelBanExpiry removes a pending unban, once', W.cancelBanExpiry(gid, 'u2') === true && W.cancelBanExpiry(gid, 'u2') === false && !W.banTimers.has(`${gid}-u2`));
  // the /ban command: a permanent ban cancels the unban left over from an earlier timed ban
  const members = new Map(), banCalls = []; const target = { id: 'u3', roles: { highest: { position: 1 } } };
  const mkGuild = (cached, memberPos = 1) => { const m = { id: 'u3', roles: { highest: { position: memberPos } } }; const g = { id: 'BT2', name: 'G', members: { me: { id: 'bot', permissions: { has: () => true }, roles: { highest: { position: 10 } } }, cache: new Map(cached ? [['u3', m]] : []), fetch: async () => m, ban: async (u, o) => { banCalls.push(o); } }, channels: { cache: new Map() } }; db.configCache.set('BT2', {}); return g; };
  const ban = async (g, opts) => { const replies = []; const user = { id: 'u3', tag: 'bad#3', toString: () => '<@u3>', send: async () => {} };
    const interaction = { guild: g, user: { id: 'm', tag: 'm#1', toString: () => '<@m>' }, deferred: false, deferReply: async () => {}, options: { getSubcommand: () => 'give', getUser: () => user, getString: k => opts[k] ?? (k === 'reason' ? 'r' : null), getInteger: k => opts[k] ?? null } };
    await runBan({ interaction, guildId: g.id, E, reply: async p => replies.push(typeof p === 'string' ? { content: p } : p) }); await wait(20); return replies.at(-1); };
  let g2 = mkGuild(true); await ban(g2, { duration: '1:0:0' }); ok('a timed ban sets a pending unban', W.banTimers.has('BT2-u3'));
  await ban(g2, {}); ok('banning the same member permanently cancels it', !W.banTimers.has('BT2-u3'));
  banCalls.length = 0; await ban(g2, { delete_days: 3 }); ok('the ban uses discord.js\'s current option (seconds), not the deprecated days', banCalls[0].deleteMessageSeconds === 3 * 86400 && banCalls[0].deleteMessageDays === undefined);
  // the unban dropdown flow also cancels it
  W.scheduleBanExpiry('BT3', 'u4', 'x#1', Date.now() + 3_600_000, 'r'); const hist = [];
  const ug = { id: 'BT3', name: 'G', bans: { fetch: async () => ({ user: { id: 'u4', tag: 'x#4', send: async () => {} } }) }, members: { unban: async () => {} }, channels: { cache: new Map() } }; db.configCache.set('BT3', {});
  const modal = { customId: 'unban_modal_u4', guild: ug, user: { tag: 'm#1', toString: () => '<@m>' }, member: { permissions: { has: () => true }, roles: { cache: new Map() } }, isModalSubmit: () => true, isButton: () => false, isStringSelectMenu: () => false, fields: { getTextInputValue: k => (k === 'reason' ? 'appeal accepted' : '') }, deferUpdate: async () => {}, editReply: async p => hist.push(p) };
  await unbanHandler.handle(modal); await wait(20); ok('unbanning someone by hand cancels their pending timed-ban timer', !W.banTimers.has('BT3-u4') && hist.length === 1);

  console.log('members missing from the capped cache are looked up, not declared absent');
  ok('memberOf uses the cache first, then Discord, and gives null for someone who really is not there', await H.memberOf({ members: { cache: new Map([['a', { id: 'a' }]]), fetch: async () => { throw new Error('should not be called'); } } }, 'a') && (await H.memberOf({ members: { cache: new Map(), fetch: async id => ({ id }) } }, 'b')).id === 'b' && (await H.memberOf({ members: { cache: new Map(), fetch: async () => { throw new Error('Unknown Member'); } } }, 'c')) === null);
  let tg = mkGuild(false); let timed = 0; const m3 = await tg.members.fetch(); m3.timeout = async () => { timed++; }; m3.communicationDisabledUntilTimestamp = null; tg.members.fetch = async () => m3;
  { const replies = []; const user = { id: 'u3', tag: 'bad#3', toString: () => '<@u3>', send: async () => {} };
    const interaction = { guild: tg, user: { id: 'm', tag: 'm#1', toString: () => '<@m>' }, deferred: false, deferReply: async () => {}, options: { getSubcommand: () => 'give', getUser: () => user, getString: k => (k === 'duration' ? '10:0' : 'r') } };
    await runTimeout({ interaction, guildId: 'BT2', E, reply: async p => replies.push(p) }); await wait(20); ok('/timeout works for a member who is not in the cache (it used to answer "not in this server")', timed === 1 && !/not in this server/.test(JSON.stringify(replies))); }
  g2 = mkGuild(false, 12); banCalls.length = 0; { const r = await ban(g2, {}); ok('/ban checks the role order of a member who is not cached, instead of skipping the check', /equal to or above mine/.test(r.content) && banCalls.length === 0); }
  const offenders = []; const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.js') && f.name !== 'helpers.js') fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/members\.cache\.get\(/.test(l) && !/fetch|\?\? /.test(l) && !/^\s*\/\//.test(l)) offenders.push(`${path.relative(SRC, p)}:${i + 1}`); }); } }; walk(SRC.replace(/\/$/, ''));
  ok('no command looks a member up in the cache alone any more' + (offenders.length ? ' (' + offenders.join(', ') + ')' : ''), offenders.length === 0);

  console.log('the sweep report is the same for /ban and /kick');
  purges.length = 0; purgeResult = { deleted: 4, failed: 2, tooOld: 0, capped: [], errors: [], skipped: [] }; g2 = mkGuild(true); g2.channels.cache.set('c1', { id: 'c1', isTextBased: () => true, permissionsFor: () => ({ has: () => true }) });
  { const r = await ban(g2, { delete_messages: '1:0:0' }); const t = JSON.stringify(j(r.embeds[0])); ok('failed deletions now make /ban say the sweep was incomplete (it used to ignore them)', purges.length === 1 && /incomplete/.test(t) && /4 msgs/.test(t)); }
  purgeResult = { deleted: 4, failed: 0, tooOld: 0, capped: [], errors: [], skipped: [] }; { const r = await ban(g2, { delete_messages: '1:0:0' }); ok('a clean sweep says nothing more', !/incomplete/.test(JSON.stringify(j(r.embeds[0])))); }

  console.log('a warning in a server the bot has left does not linger');
  db.activeWarnings.set('gone-1', { guildId: 'gone', userId: 'u', roleId: 'r', level: 1 }); sqlLog.length = 0;
  W.scheduleWarningRemoval('gone-1', 'gone', 'u', 'r', Date.now() - 1, 'c'); await wait(40);
  ok('its record is removed (it used to stay, and be retried at every restart)', !db.activeWarnings.has('gone-1') && !W.warningTimers.has('gone-1') && sqlLog.some(x => x.tag === 'warn-del' && x.p[0] === 'gone-1'));

  console.log('spam messages: the count is what was really removed');
  const mkSpam = (canManage, deleteMsg) => { const id = 'SP' + Math.floor(Math.random() * 1e9), sent = [], logs = [], bulk = [];
    const chan = { id: 'c1', name: 'c1', toString: () => '<#c1>', bulkDelete: async ids => { bulk.push(...ids); }, messages: { fetch: async () => null }, send: async p => { sent.push(p); } };
    const logCh = { id: 'log', send: async p => { logs.push(j(p.embeds[0])); return { id: 'l' }; } };
    const g = { id, name: 'G', members: { me: { permissions: { has: () => true }, permissionsIn: () => ({ has: f => (f === P.ManageMessages ? canManage : true) }) }, cache: new Map(), fetch: async () => null }, channels: { cache: new Map([['c1', chan], ['log', logCh]]) }, roles: { everyone: {}, cache: new Map() } };
    db.configCache.set(id, { logChannelId: 'log', spamProt: { deleteMsg } }); return { id, g, chan, sent, logs, bulk }; };
  const speak = async w => { for (let i = 0; i < 6; i++) { client.emit('messageCreate', { id: 'm' + Math.random(), guild: w.g, member: { permissions: { has: () => false } }, author: { id: 'sp1', tag: 'sp#1', bot: false, send: async () => {} }, channel: w.chan, content: 'buy cheap gold now at example dot com', attachments: new Collection(), reactions: { cache: new Map() }, delete: async () => {} }); await wait(30); } await wait(60); };
  let sp = mkSpam(true, true); await speak(sp); let announce = j(sp.sent.find(s => s.embeds).embeds[0]); let logE = sp.logs.find(l => /Spam Auto-Removed/.test(l.title));
  ok('deleting is on: the announcement and the log both show the messages that were removed', announce.fields.find(f => f.name === 'Messages Removed') && sp.bulk.length === 5 && /^5 of 5$/.test(logE.fields.find(f => f.name === 'Messages Removed').value));
  sp = mkSpam(true, false); await speak(sp); announce = j(sp.sent.find(s => s.embeds).embeds[0]); logE = sp.logs.find(l => /Spam Auto-Removed/.test(l.title));
  ok('deleting is off: nothing is claimed as removed (it said 5 removed while deleting nothing)', sp.bulk.length === 0 && /detected/.test(announce.description) && announce.fields[0].name === 'Messages Detected' && /^0 of 5$/.test(logE.fields.find(f => f.name === 'Messages Removed').value));
  sp = mkSpam(false, true); await speak(sp); logE = sp.logs.find(l => /Spam Auto-Removed/.test(l.title)); ok('no Manage Messages permission: also honest', sp.bulk.length === 0 && /^0 of 5$/.test(logE.fields.find(f => f.name === 'Messages Removed').value));

  console.log('the warning list survives a user with many warnings');
  const lg = 'WL1'; db.configCache.set(lg, { levels: { 1: { name: 'First', roleId: 'r', roleName: 'r', durationMs: 1, durationDisplay: '1d' } } });
  for (let k = 0; k < 40; k++) db.activeWarnings.set(`${lg}-u-${k}`, { guildId: lg, userId: 'u', userTag: 'many#1', level: 1, levelName: 'First', roleId: 'r', roleName: 'r', expiresAt: Date.now() + 1e6, isForever: false });
  let built; let threw = false; try { built = await buildWarnlistEmbed(lg, 0); } catch (e) { threw = e.message; }
  const field = j((built?.embed ?? built)?.toJSON ? (built.embed ?? built) : built?.embeds?.[0] ?? built).fields?.[0];
  ok('40 warnings for one user no longer break the command: the field is cut to fit 1024 characters', !threw && field && field.value.length <= 1024 && /and more/.test(field.value));
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
