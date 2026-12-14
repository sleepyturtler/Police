const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection, PermissionFlagsBits: P } = require('discord.js');
const S = SRC + '';
const db = require(S + 'db'); const history = []; 
db.pool.query = async (sql, params) => { if (/INSERT INTO history/.test(sql)) history.push(params[2]); return { rows: [], rowCount: 0 }; };
const { client } = require(S + 'client'); client.user = { tag: 'Police#0001', id: 'botid' };
require(S + 'honeypot/detect'); require(S + 'spam/detect');
const { crossPostTracker } = require(S + 'spam/crosspost');
const C = require(S + 'constants');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const perms = (...list) => { const set = new Set(list); return { has: x => Array.isArray(x) ? x.every(y => set.has(y)) : set.has(x) }; };
const ALL_BOT = [P.ManageMessages, P.ModerateMembers, P.BanMembers, P.ViewChannel, P.ReadMessageHistory, P.SendMessages];

let uid = 0;
function world({ botPerms = ALL_BOT, botPos = 10, memberPos = 1, level = 'softban', memberPerms = [], warnDm } = {}) {
  const log = [], sent = [], deletedBatches = [], now = Date.now();
  const mkChannel = (id, msgs) => ({ id, isTextBased: () => true, send: async o => { sent.push({ ch: id, o }); return { id: 'm' }; },
    messages: { fetch: async () => { log.push(`fetch:${id}`); const c = new Collection(); for (const m of msgs) c.set(m.id, m); return c; } },
    bulkDelete: async batch => { deletedBatches.push({ ch: id, ids: batch.map(m => m.id) }); log.push(`bulkDelete:${id}`); } });
  const user = 'u' + (++uid), other = 'other';
  const msgs = [{ id: 'a1', author: { id: user }, createdTimestamp: now - 3600e3 }, { id: 'a2', author: { id: other }, createdTimestamp: now - 3000e3 }, { id: 'a3', author: { id: user }, createdTimestamp: now - 23 * 3600e3 }, { id: 'a4', author: { id: user }, createdTimestamp: now - 30 * 3600e3 }];
  const sting = mkChannel('sting', []), general = mkChannel('general', msgs), logCh = mkChannel('log', []);
  const channels = new Collection([['sting', sting], ['general', general], ['log', logCh]]);
  const me = { permissions: perms(...botPerms), permissionsIn: () => perms(...botPerms), roles: { highest: { position: botPos } } };
  const guild = { id: 'g1', name: 'Test Guild', ownerId: 'owner', roles: { everyone: { id: 'g1' } }, members: { me,
      ban: async (id, o) => { log.push('ban'); guild._ban = { id, o }; }, unban: async () => { log.push('unban'); }, fetch: async () => null }, channels: { cache: channels } };
  const member = { id: user, permissions: perms(...memberPerms), roles: { highest: { position: memberPos }, cache: new Map() }, timeout: async (ms, r) => { log.push('timeout'); member._timeout = { ms, r }; } };
  const author = { id: user, tag: 'bot#0001', bot: false, send: async () => { log.push('dm'); } };
  let deleted = 0;
  const message = { id: 'trap1', guild, author, member, content: 'free nitro http://x', channel: { id: 'sting', toString: () => '#sting' }, attachments: new Map(), reactions: { cache: new Map() }, delete: async () => { deleted++; log.push('trapdelete'); } };
  db.configCache.set('g1', { sting: { enabled: true, channelId: 'sting', level, timeoutMs: 3600e3, timeoutDisplay: '1h', warningMessage: false }, logChannelId: 'log', ...(warnDm === false ? { warnDm: false } : {}) });
  return { guild, member, author, message, log, sent, deletedBatches, history: () => history.slice(), deletedCount: () => deleted };
}
const fire = async w => { await client.emit('messageCreate', w.message); await new Promise(r => setTimeout(r, 60)); };
const logEmbed = w => w.sent.find(s => s.ch === 'log')?.o.embeds[0].toJSON();
const field = (e, n) => e.fields.find(f => f.name === n)?.value;
const reset = () => { history.length = 0; };

(async () => {
  console.log('level: delete only'); reset();
  let w = world({ level: 'delete' }); await fire(w);
  ok('trap message deleted', w.deletedCount() === 1);
  ok('no timeout, ban or unban', !w.log.includes('timeout') && !w.log.includes('ban') && !w.log.includes('unban'));
  ok('only the user\'s messages from the last 24h are bulk deleted (a1, a3; not other user, not 30h old)', JSON.stringify(w.deletedBatches) === JSON.stringify([{ ch: 'general', ids: ['a1', 'a3'] }]));
  ok('user was DMed', w.log.includes('dm'));
  ok('log says Suspect Apprehended with 2 messages removed', /Apprehended/.test(logEmbed(w).title) && /^2 /.test(field(logEmbed(w), 'Messages Removed')));
  ok('history entry is sting_remove / delete', history[0]?.type === 'sting_remove' && history[0].stingLevel === 'delete' && history[0].level === undefined);

  console.log('level: timeout + delete'); reset();
  w = world({ level: 'timeout' }); await fire(w);
  ok('member timed out for the configured length', w.member._timeout?.ms === 3600e3);
  ok('timeout then cleanup', w.log.indexOf('timeout') < w.log.indexOf('bulkDelete:general'));
  ok('messages purged', w.deletedBatches[0]?.ids.length === 2);
  ok('no ban', !w.log.includes('ban'));
  ok('log shows the timeout result', /Timed out for 1h/.test(field(logEmbed(w), 'Result')));

  console.log('level: softban'); reset();
  w = world({ level: 'softban' }); await fire(w);
  ok('DM is sent BEFORE the ban', w.log.indexOf('dm') < w.log.indexOf('ban'));
  ok('ban then unban', w.log.indexOf('ban') < w.log.indexOf('unban'));
  ok('Discord is asked to delete 24h (86400s) of messages', w.guild._ban.o.deleteMessageSeconds === 86400);
  ok('no history fetching needed (message cache is off, Discord does the deleting)', !w.log.some(l => l.startsWith('fetch:')));
  ok('log says Softbanned', field(logEmbed(w), 'Result') === 'Softbanned');

  console.log('level: ban'); reset();
  w = world({ level: 'ban' }); await fire(w);
  ok('banned, never unbanned', w.log.includes('ban') && !w.log.includes('unban'));
  ok('24h deletion window passed to Discord', w.guild._ban.o.deleteMessageSeconds === 86400);
  ok('log says Banned', field(logEmbed(w), 'Result') === 'Banned');

  console.log('DM preference'); reset();
  w = world({ level: 'ban', warnDm: false }); await fire(w);
  ok('no DM when notifications are off', !w.log.includes('dm') && w.log.includes('ban'));

  console.log('blocked punishments'); reset();
  w = world({ level: 'ban', botPerms: [P.ManageMessages, P.ViewChannel, P.ReadMessageHistory, P.SendMessages] }); await fire(w);
  ok('no Ban Members permission: no ban attempted', !w.log.includes('ban'));
  ok('still cleans up their messages', w.deletedBatches[0]?.ids.length === 2);
  ok('log says punishment not applied and names the missing permission', /Not Applied/.test(logEmbed(w).title) && /Ban Members/.test(field(logEmbed(w), 'Notes')));
  reset(); w = world({ level: 'softban', botPos: 5, memberPos: 5 }); await fire(w);
  ok('user role equal to the bot role: no ban attempted', !w.log.includes('ban'));
  ok('log explains the role hierarchy', /equal to or above/.test(field(logEmbed(w), 'Notes')));

  console.log('who is exempt'); reset();
  for (const [label, p] of [['Administrator', P.Administrator], ['Manage Messages', P.ManageMessages], ['Manage Server', P.ManageGuild]]) {
    w = world({ level: 'ban', memberPerms: [p] }); await fire(w);
    ok(`${label} is never punished or even deleted`, w.log.length === 0 && w.deletedCount() === 0);
  }
  w = world({ level: 'ban' }); w.message.channel.id = 'general'; await fire(w);
  ok('a post in any other channel is ignored', w.log.length === 0);

  console.log('spam burst'); reset();
  w = world({ level: 'softban' }); const second = { ...w.message, id: 'trap2' }; let d2 = 0; second.delete = async () => { d2++; };
  client.emit('messageCreate', w.message); client.emit('messageCreate', second); await new Promise(r => setTimeout(r, 120));
  ok('second message from the same user is just deleted', d2 === 1);
  ok('only one ban', w.log.filter(l => l === 'ban').length === 1);

  console.log('cross-channel ignores administrators'); 
  const text = 'check out my amazing referral link for free stuff http://example.com/abc';
  const mk = (id, perms) => ({ id: 'x' + Math.random(), guild: { id: 'gcp' }, author: { id, bot: false, tag: id }, member: { permissions: perms }, content: text, channel: { id: 'c' + Math.random() }, attachments: new Map(), reactions: { cache: new Map() } });
  db.configCache.set('gcp', {});
  client.emit('messageCreate', mk('admin1', perms(P.Administrator))); client.emit('messageCreate', mk('plain1', perms()));
  await new Promise(r => setTimeout(r, 80));
  ok('an administrator\'s message is not tracked at all', !crossPostTracker.has('gcp-admin1'));
  ok('a normal member\'s message is still tracked', crossPostTracker.has('gcp-plain1'));

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
