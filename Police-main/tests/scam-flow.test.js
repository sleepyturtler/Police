const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'), http = require('http'); const { Collection, PermissionFlagsBits: P, EmbedBuilder } = require('discord.js'); const sharp = require('sharp');
const S = SRC + ''; const G = require('./helpers/images');
const db = require(S + 'db'); const rows = { scam: [], hist: [] }; let nextId = 100;
db.pool.query = async (sql, p) => {
  if (/INSERT INTO scam_hashes/.test(sql)) { const r = { id: nextId++, hash: p[1], phash: p[2], thumb: p[3], width: p[4], height: p[5], label: p[6], added_by: p[7], added_at: p[8] }; rows.scam.push(r); return { rows: [r], rowCount: 1 }; }
  if (/UPDATE scam_hashes/.test(sql)) { const r = { id: p[1], hash: p[2], phash: p[3], thumb: p[4], width: p[5], height: p[6], label: 'old label', added_by: 'x', added_at: 1 }; rows.upgraded = r; return { rows: [r], rowCount: 1 }; }
  if (/INSERT INTO history/.test(sql)) rows.hist.push(p[2]);
  return { rows: [], rowCount: 0 };
};
const { client } = require(S + 'client'); client.user = { tag: 'Police#0001', id: 'bot' };
const store = require(S + 'scam/store'); const { runScam } = require(S + 'commands/scam'); require(S + 'scam/detect');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
(async () => {
  const imgs = { a: await G.png(G.darkUI(1)), b: await G.png(G.darkUI(2)) }; imgs.ajpg = await sharp(imgs.a).jpeg({ quality: 55 }).toBuffer(); imgs.aborder = await sharp(imgs.a).extend({ top: 40, bottom: 40, left: 40, right: 40, background: '#202225' }).png().toBuffer();
  const srv = http.createServer((q, s) => { const k = q.url.slice(1).split('.')[0]; s.writeHead(200); s.end(imgs[k]); }).listen(0); await new Promise(r => srv.on('listening', r)); const url = k => `http://127.0.0.1:${srv.address().port}/${k}.png`;

  const E = (c, t) => new EmbedBuilder().setColor(c).setTitle(t);
  const cmd = async (sub, key, label) => { let out; const interaction = { options: { getSubcommand: () => sub, getAttachment: () => ({ url: url(key), contentType: 'image/png', name: key + '.png' }), getString: () => label, getBoolean: () => null, getInteger: () => null }, deferReply: async () => {}, deferred: true, guild: { roles: { everyone: { permissions: { has: () => false } }, cache: new Map() } }, editReply: async o => { out = o; }, user: { tag: 'mod#1' } };
    await runScam({ interaction, guildId: 'g1', E, reply: async o => { out = typeof o === 'string' ? { content: o } : o; } }); return out; };
  const title = o => o.embeds?.[0]?.toJSON().title;

  console.log('/scam add');
  let r = await cmd('add', 'a', 'Nitro scam');
  ok('registers a new image', title(r) === 'Scam Image Registered');
  ok('stored with phash, a 1 KB thumbnail and dimensions', rows.scam[0].phash && rows.scam[0].thumb.length === 1024 && rows.scam[0].width === 800);
  r = await cmd('add', 'ajpg', 'same again');
  ok('a jpeg copy of the same image is rejected as already registered', /Already registered/.test(r.content));
  r = await cmd('add', 'b', 'Other scam');
  ok('an unrelated image registers separately', title(r) === 'Scam Image Registered' && rows.scam.length === 2);

  console.log('legacy upgrade');
  const sigA = await require(S + 'scam/hashing').computeSignature(imgs.a);
  store.scamHashCache.set('g2', [store.rowToEntry({ id: 7, hash: sigA.dhash, phash: null, thumb: null, width: null, height: null, label: 'old scam', added_by: 'x', added_at: 1 })]);
  ok('legacy entry is recognised', store.scamHashCache.get('g2')[0].thumb === null);
  const interaction2 = r; // (placeholder to keep structure simple)
  let out; const i2 = { options: { getSubcommand: () => 'add', getAttachment: () => ({ url: url('a'), contentType: 'image/png', name: 'a.png' }), getString: () => 'again' }, deferReply: async () => {}, guild: { roles: { everyone: { permissions: { has: () => false } }, cache: new Map() } }, user: { tag: 'mod#1' } };
  await runScam({ interaction: i2, guildId: 'g2', E, reply: async o => { out = o; } });
  ok('re-adding the same image upgrades the legacy entry in place instead of duplicating', title(out) === 'Scam Image Upgraded' && rows.upgraded?.id === 7);
  ok('the cached entry now has a full signature', store.scamHashCache.get('g2')[0].thumb?.length === 1024 && store.scamHashCache.get('g2').length === 1);

  console.log('detection listener');
  // guild g1 has two full entries in cache (a, b). Build a message carrying attachments.
  const sent = [];
  const logCh = { id: 'log', send: async o => { sent.push(o); } };
  const chan = { id: 'chat', send: async o => { sent.push(o); } };
  const me = { permissions: { has: () => true }, permissionsIn: () => ({ has: () => true }) };
  const guild = { id: 'g1', name: 'G', members: { me, cache: new Map(), fetch: async () => null }, channels: { cache: new Map([['log', logCh]]) }, roles: { everyone: {}, cache: new Map() } };
  db.configCache.set('g1', { logChannelId: 'log' });
  store.clearGlobalScamHashCache(); // global list: none (pool mock returns [])
  const post = async key => { let del = 0; const m = { id: 'm' + Math.random(), guild, author: { id: 'u9', tag: 'x#1', bot: false, send: async () => {} }, channel: chan, content: '', attachments: new Collection([['att' + Math.random(), { id: 'att' + Math.random(), url: url(key), name: key + '.png', contentType: 'image/png', size: 5000 }]]), reactions: { cache: new Map() }, delete: async () => { del++; } };
    sent.length = 0; rows.hist.length = 0; client.emit('messageCreate', m); await new Promise(r => setTimeout(r, 600)); return { deleted: del, sent: sent.slice(), hist: rows.hist.slice() }; };
  let res = await post('ajpg');
  ok('a jpeg copy of a registered scam is removed', res.deleted === 1 && res.hist[0]?.type === 'scam_remove');
  const logEmbed = res.sent.find(s => s.embeds?.[0]?.toJSON().title?.startsWith('Scam Image Auto-Removed'))?.embeds[0].toJSON();
  ok('the log shows the verification evidence (pHash + shape correlation)', /shape correlation \d+%/.test(logEmbed.fields.find(f => f.name === 'Verification')?.value));
  res = await post('aborder');
  ok('a copy re-posted inside a border is caught as a cropped region', res.deleted === 1 && res.sent.some(s => s.embeds?.[0]?.toJSON().fields?.some(f => f.name === 'Match Type' && f.value === 'Cropped region')));
  ok('a near-match review with buttons is posted for the cropped match', res.sent.some(s => s.components?.length));
  const fresh = await post('b'); // b is registered too
  ok('the other registered image is removed too', fresh.deleted === 1);
  // unregistered: make a "c" image
  imgs.c = await G.png(G.darkUI(4242)); 
  res = await post('c');
  ok('an unrelated dark-mode screenshot is left alone', res.deleted === 0 && res.hist.length === 0 && res.sent.length === 0);

  console.log(`\n${pass} checks passed`); srv.close(); process.exit(0);
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
