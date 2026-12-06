// Discord rejects a whole message update when two components share a custom id (and when an id is over 100 characters), which
// shows up to the user as "interaction failed". This renders every screen the bot builds, in several server setups, and checks
// both the plain components and the Components V2 conversion that is actually sent. It exists because the remove-path
// confirmation once reused the Paths tab button's id for its Cancel button.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot', displayAvatarURL: () => null };
const V = require(S + 'ui/v2'); const { renderWarnings, renderSettings } = require(S + 'panels'); const { renderSting } = require(S + 'sting-panel'); const F = require(S + 'warnflow'); const Wz = require(S + 'welcome');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const problems = p => { const seen = {}, bad = []; const walk = (x, path) => { x = j(x); if (x.custom_id) { (seen[x.custom_id] ??= []).push(path); if (x.custom_id.length > 100) bad.push(`too long: ${x.custom_id.slice(0, 40)}...`); } (x.components ?? []).forEach((c, i) => walk(c, `${path}.${i}`)); };
  (p.components ?? []).forEach((c, i) => walk(c, 'c' + i)); for (const [id, at] of Object.entries(seen)) if (at.length > 1) bad.push(`duplicate ${id} at ${at.join(' and ')}`); return bad; };
const check = (label, payload) => { const bad = [...problems(payload), ...problems(V.toV2Payload(payload)).map(x => 'after V2: ' + x)]; ok(`${label}: no duplicate or oversized custom ids`, bad.length === 0 || (console.log(bad), false)); };
const lv = (r, n) => ({ roleId: r, roleName: r, name: n, durationMs: 1, isForever: false, durationDisplay: '7d' });
const roles = new Map([['r1', { id: 'r1', name: 'r1', position: 1, toString: () => '<@&r1>' }]]);
const guild = { id: 'G1', name: 'G', roles: { cache: roles, everyone: { id: 'G1' } }, channels: { cache: new Map() }, members: { me: { id: 'bot', roles: { highest: { position: 9 } }, permissions: { has: () => true }, permissionsIn: () => ({ has: () => true }) } } };
const setups = {
  'an old single-ladder server': { levels: { 1: lv('r1', 'A'), 2: lv('r1', 'B') }, escalation: { thresholds: { 1: 3 }, timeouts: {} } },
  'a server with two paths': { paths: { discord: { name: 'Discord', levels: { 1: lv('r1', 'A') }, escalation: { thresholds: { 1: 3 } } }, ingame: { name: 'In-game', levels: { 1: lv('r1', 'Z'), 2: lv('r1', 'Y') }, escalation: { thresholds: { 1: 2 } } } } },
  'a brand new server': {},
};
(async () => {
  for (const [name, cfg] of Object.entries(setups)) {
    console.log(name); db.configCache.set('G1', { ...cfg, logChannelId: 'x' });
    for (const tab of ['lv', 'es', 'rs', 'pa']) for (const opts of [{}, { pickRole: true }, { pickRename: true }, { confirmRemove: 'ingame' }, { confirmRemove: 'discord' }, { note: 'a note' }])
      for (const pid of [null, 'discord', 'ingame']) check(`/config warnings ${tab} ${JSON.stringify(opts)} on ${pid ?? 'default'}`, await renderWarnings(guild, pid, tab, opts));
    check('/config settings', await renderSettings(guild)); check('/sting view', await renderSting(guild));
    if (cfg.levels || cfg.paths) for (const step of ['path', 'level', 'reason', 'confirm']) for (const pathId of (cfg.paths ? ['discord', 'ingame'] : ['discord'])) // the warning guide needs a level to exist check(`/warning give, ${step} step on ${pathId}`, await F.render({ id: 'F1', modId: 'm', guildId: 'G1', targetId: 't', targetTag: 't#1', pathId, pathLocked: false, step, level: 1, reason: 'x' }));
    for (const goals of ['a', 'l', 'w', 'r', 's', 'p', 'alwrsp']) for (let i = 0; i < goals.length; i++) check(`setup guide ${goals} step ${i + 1}`, await Wz.renderStep(guild, goals.split(''), i));
    check('welcome message', Wz.renderWelcome(guild, { user: { toString: () => '<@u>' } })); check('Quick-Start', await Wz.renderQuickStart(guild));
  }
  console.log('the /ban remove list');
  const { buildUnbanList } = require(S + 'ui/embeds'); const fakeBans = Array.from({ length: 330 }, (_, i) => ({ user: { id: String(100000000000000000n + BigInt(i)), tag: `u${i}#1` }, reason: 'r' }));
  for (const page of [0, 1, 2, 3]) check(`unban list page ${page + 1} of 4 (330 users)`, buildUnbanList(fakeBans, 'G1', page));
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
