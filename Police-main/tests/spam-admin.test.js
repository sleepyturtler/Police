// Spam and cross-channel detection ignore administrators (and so the server owner); everyone else is still caught.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); const hist = []; db.pool.query = async (sql, p) => { if (/INSERT INTO history/.test(sql)) hist.push(p[2]); return { rows: [], rowCount: 0 }; };
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' }; require(S + 'spam/detect'); const { spamCooldown, spamTracker } = require(S + 'spam/spam'); const { crossPostTracker } = require(S + 'spam/crosspost');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const wait = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
function world() {
  const gid = 'S' + (++n), acts = { bulk: [], sends: 0, deletes: 0 }, me = { permissions: { has: () => true }, permissionsIn: () => ({ has: () => true }) };
  const chans = new Map(), mkCh = id => { const c = { id, name: id, toString: () => `<#${id}>`, bulkDelete: async ids => { acts.bulk.push(...ids); }, messages: { fetch: async () => null }, send: async () => { acts.sends++; } }; chans.set(id, c); return c; };
  ['c1', 'c2', 'c3', 'c4'].forEach(mkCh);
  const guild = { id: gid, name: 'G', members: { me, cache: new Map(), fetch: async () => null }, channels: { cache: chans }, roles: { everyone: {}, cache: new Map() } };
  db.configCache.set(gid, {}); // defaults: spam = 5 similar messages in 10 s, cross-channel = the same text in 3 channels
  return { gid, guild, acts, chans };
}
const say = async (w, { admin, user = 'u1', channel = 'c1', text, noMember = false }) => {
  const m = { id: 'm' + Math.floor(Math.random() * 1e9), guild: w.guild, member: noMember ? null : { permissions: { has: f => admin && f === require('discord.js').PermissionFlagsBits.Administrator } }, author: { id: user, tag: `${user}#1`, bot: false, send: async () => {} }, channel: w.chans.get(channel), content: text,
    attachments: new Collection(), reactions: { cache: new Map() }, delete: async () => { w.acts.deletes++; } };
  client.emit('messageCreate', m); await wait(30); return m;
};
const acted = w => w.acts.bulk.length + w.acts.sends + w.acts.deletes;
(async () => {
  console.log('spam: five similar messages in one channel');
  let w = world(); for (let i = 0; i < 6; i++) await say(w, { admin: false, text: 'buy cheap gold now at example dot com' });
  ok('a normal member is caught: the messages are deleted, the removal announced and recorded', w.acts.bulk.length === 5 && w.acts.sends >= 1 && hist.length === 1);
  w = world(); hist.length = 0; spamCooldown.clear(); for (let i = 0; i < 8; i++) await say(w, { admin: true, user: 'boss', text: 'buy cheap gold now at example dot com' });
  ok('an administrator posting the same message eight times is left completely alone', acted(w) === 0);
  ok('nothing is even tracked for them, and nothing goes into the history', ![...spamTracker.keys()].some(k => k.startsWith(`${w.gid}-`)) && hist.length === 0);

  console.log('cross-channel: the same text in three channels');
  w = world(); const txt = 'Join my referral program today and earn money fast, link in bio';
  for (const c of ['c1', 'c2', 'c3']) await say(w, { admin: false, user: 'u2', channel: c, text: txt });
  ok('a normal member is caught', acted(w) > 0);
  w = world(); for (const c of ['c1', 'c2', 'c3', 'c4']) await say(w, { admin: true, user: 'boss2', channel: c, text: txt });
  ok('an administrator is not, and nothing is tracked for them', acted(w) === 0 && ![...crossPostTracker.keys()].some(k => k.startsWith(`${w.gid}-`)));

  console.log('who counts as an administrator');
  w = world(); spamCooldown.clear(); for (let i = 0; i < 6; i++) await say(w, { admin: false, user: 'mod1', text: 'another repeated sales message for you all' });
  ok('only the Administrator permission exempts: a moderator without it is still caught', w.acts.bulk.length === 5);
  w = world(); spamCooldown.clear(); for (let i = 0; i < 6; i++) await say(w, { admin: false, noMember: true, user: 'ghost', text: 'one more repeated message to check things' });
  ok('a member who cannot be resolved (no member object) is treated as a normal member', w.acts.bulk.length === 5);
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
