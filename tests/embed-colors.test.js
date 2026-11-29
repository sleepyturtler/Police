const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'), fs = require('fs'), path = require('path'); const d = require('discord.js'); const { EmbedBuilder } = d;
const S = SRC + ''; const V = require(S + 'ui/v2'); const db = require(S + 'db');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const json = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const accent = hex => json(V.toV2Payload({ embeds: [new EmbedBuilder().setColor(hex).setTitle('t')] }).components[0]).accent_color;
const RED = 0xE74C3C, BLUE = 0x1E40AF;
(async () => {
  console.log('the color rule');
  ok('#ff0000 and #E74C3C are red', accent('#ff0000') === RED && accent('#E74C3C') === RED);
  ok('orange becomes dark blue (#ff6600, #FFA500, #ff9900)', ['#ff6600', '#FFA500', '#ff9900'].every(c => accent(c) === BLUE));
  ok('green, blurple, light blue and purple become dark blue', ['#00ff00', '#5865F2', '#0099ff', '#9b59b6'].every(c => accent(c) === BLUE));
  ok('an embed with no color is dark blue', json(V.toV2Payload({ embeds: [new EmbedBuilder().setTitle('t')] }).components[0]).accent_color === BLUE);
  ok('view() with an explicit color keeps it (your helper\'s behavior)', json(V.view(V.RED, ['x']).components[0]).accent_color === V.RED);

  console.log('every mod-log entry is red');
  const sent = []; const logCh = { send: async p => { sent.push(p); } };
  db.configCache.set('g', { logChannelId: 'log' }); const guild = { channels: { cache: new Map([['log', logCh]]) } };
  const { logMod } = require(S + 'helpers');
  for (const [name, color] of [['green reversal', '#00ff00'], ['orange', '#ff6600'], ['blue', '#5865F2'], ['already red', '#ff0000']]) {
    sent.length = 0; await logMod(guild, 'g', new EmbedBuilder().setColor(color).setTitle(name));
    ok(`a ${name} log embed is posted red`, sent[0].embeds[0].toJSON().color === 0xff0000);
  }
  let body = null; const client = { options: {}, rest: { post: async (r, { body: b }) => { body = b; return { id: '9' }; } } };
  const ch = Object.create(d.TextChannel.prototype); Object.defineProperty(ch, 'client', { value: client }); Object.defineProperty(ch, 'id', { value: '1' }); ch.messages = { cache: { get: () => ({ id: '9' }) }, _add: x => x };
  require(S + 'client'); await logMod({ channels: { cache: new Map([['log', ch]]) } }, 'g', new EmbedBuilder().setColor('#00ff00').setTitle('Member Unbanned')); await new Promise(r => setTimeout(r, 100)); // logMod does not await the send
  ok('through the real send path the container has the red side color', body.components[0].accent_color === RED);

  console.log('every titled embed in the source, by what it will look like');
  const rows = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []);
  for (const f of walk(S)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    for (const m of line.matchAll(/\bemb\('([^']{3,60})'(?:,\s*(RED|BLUE))?\)/g)) rows.push({ file: path.relative(S, f), title: m[1].trim(), color: m[2] === 'RED' ? 'RED ' : 'blue' });
    for (const m of line.matchAll(/(?:setColor\('(#[0-9a-fA-F]{6})'\)\.setTitle\(|\bE2?\('(#[0-9a-fA-F]{6})',\s*)[`'"]([^`'"$]{3,60})(?:[`'"]|\$\{)/g)) rows.push({ file: path.relative(S, f), title: m[3].trim(), color: accent(m[1] || m[2]) === RED ? 'RED ' : 'blue' });
  }
  const by = t => rows.filter(r => r.title.includes(t));
  const want = { RED: ['Warning Issued', 'Member Banned', 'Member Kicked', 'Member Timed Out', 'You Have Been Timed Out', 'You have been kicked', 'You have been banned', 'You Received a Warning', 'Spam Auto-Removed', 'Spam Detected', 'Cross-Channel Spam Auto-Removed', 'Scam Image Auto-Removed', 'Scam Image Detected', 'Near-Match', 'Messages Deleted', 'Messages Purged', 'Warning Reinstated', 'Warning Removal Failed', 'You have been arrested', 'RESTRICTED AREA'],
    blue: ['Scam Image Registry', 'Global Scam Image Registry', 'Warning Commands', 'Moderation Commands', 'Config Commands', 'Spam Protection Config', 'Cross-Channel Spam Protection Config', 'Your Active Warnings', 'Remove a Warning', 'Confirm Unwarn', 'Unban a User', 'Warning Expired', 'Police Bot'] };
  for (const t of want.RED) { const hits = by(t); ok(`red: ${t} (${hits.map(h => h.file).join(', ')})`, hits.length > 0 && hits.every(h => h.color === 'RED ')); }
  for (const t of want.blue) { const hits = by(t); ok(`blue: ${t}`, hits.length > 0 && hits.every(h => h.color === 'blue')); }
  console.log(`  (${rows.length} titled embeds scanned: ${rows.filter(r => r.color === 'RED ').length} red, ${rows.filter(r => r.color === 'blue').length} dark blue; mod-log entries are forced red on top of this)`);
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
