const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { EmbedBuilder } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db');
db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const P = require(S + 'paths'); const W = require(S + 'warnings'); const C = require(S + 'constants');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const lv = (roleId, dur = '7d', ms = 7 * 86400e3) => ({ roleId, roleName: roleId, durationMs: ms, isForever: false, durationDisplay: dur });
const legacy = () => ({ levels: { 1: lv('r1'), 2: lv('r2'), 3: lv('r3') }, escalation: { thresholds: { 1: 3, 2: 2 }, cap: 3, timeouts: {} } });

function world(gid) {
  const sent = [], roles = new Map(), added = [], timeouts = [];
  for (const id of ['r1', 'r2', 'r3', 'g1', 'g2', 'g3']) roles.set(id, { id, name: id, position: 1, toString: () => `<@&${id}>` });
  const guild = { id: gid, name: 'G', roles: { cache: roles }, members: { me: { roles: { highest: { position: 10 } }, permissions: { has: () => true } } } };
  const member = { id: 'u1', roles: { add: async r => added.push(r.id) }, timeout: async (ms) => { timeouts.push(ms); } };
  const user = { id: 'u1', tag: 'user#1', send: async p => { sent.push(p.embeds[0].toJSON()); } };
  return { guild, member, user, sent, added, timeouts };
}
const warn = (w, gid, level, opts) => W.applyWarning(w.guild, w.member, w.user, gid, level, 'because', 'chan', 'mod#1', opts);
const esc = (w, gid, level, opts) => W.checkEscalation(w.guild, w.member, w.user, gid, level, 'chan', 'mod#1', opts);
const field = (e, n) => e.fields?.find(f => f.name === n)?.value;
(async () => {
  console.log('migration is non-destructive');
  db.configCache.set('g1', legacy()); let cfg = await db.getConfig('g1'); const before = JSON.stringify(legacy());
  ok('an old config shows up as one path called Default path, with nothing written', Object.keys(P.getPaths(cfg)).join() === 'discord' && cfg.paths === undefined && P.getPath(cfg).name === 'Default path');
  ok('its levels and escalation are the old ones', Object.keys(P.getPath(cfg).levels).length === 3 && P.getPath(cfg).escalation.cap === 3);
  let r = await P.addPath('g1', { name: 'In-game', emoji: '🎮' }); cfg = await db.getConfig('g1');
  ok('the first edit copies the old setup into cfg.paths', Object.keys(cfg.paths).join() === 'discord,in-game' && Object.keys(cfg.paths.discord.levels).length === 3);
  ok('the old keys are left exactly as they were (rolling back to an old build still works)', JSON.stringify({ levels: cfg.levels, escalation: cfg.escalation }) === JSON.stringify(JSON.parse(before)));
  ok('the copy is independent of the old keys', (() => { cfg.paths.discord.levels[9] = lv('x'); const leaked = !!cfg.levels[9]; delete cfg.paths.discord.levels[9]; return !leaked; })());

  console.log('paths: limits and validation');
  ok('a duplicate name (any case) is rejected', (await P.addPath('g1', { name: 'IN-GAME' })).error?.includes('already exists'));
  ok('a blank name is rejected', !!(await P.addPath('g1', { name: '   ' })).error);
  for (let i = 0; i < 3; i++) await P.addPath('g1', { name: 'Extra ' + i });
  ok(`at most ${C.MAX_PATHS} paths`, (await P.addPath('g1', { name: 'One too many' })).error?.includes(String(C.MAX_PATHS)) && Object.keys((await db.getConfig('g1')).paths).length === C.MAX_PATHS);
  db.configCache.set('g2', { levels: {} }); r = await P.addPath('g2', { name: 'In-game', emoji: '🎮' }); cfg = await db.getConfig('g2');
  ok('a new path starts empty: no levels, no escalation, and no offenses list any more', Object.keys(cfg.paths[r.id].levels).length === 0 && cfg.paths[r.id].offenses === undefined && cfg.paths[r.id].escalation.thresholds && P.getPath(cfg, r.id).name === 'In-game');
  r = await P.addPath('g2', { name: 'In game!' }); ok('a name that slugs the same gets a unique id', r.id && r.id !== 'in-game' && !!(await db.getConfig('g2')).paths[r.id]);
  ok('the last path cannot be removed', (await (async () => { db.configCache.set('g3', { levels: {} }); return P.removePath('g3', 'discord'); })()).error?.includes('only path'));
  db.activeWarnings.set('g2-u1-1-1', { guildId: 'g2', userId: 'u1', level: 1, pathId: 'in-game' });
  ok('a path with active warnings cannot be removed', (await P.removePath('g2', 'in-game')).error?.includes('active warning'));
  db.activeWarnings.clear();
  ok('an empty path can be removed', !(await P.removePath('g2', 'in-game')).error && !(await db.getConfig('g2')).paths['in-game']);

  console.log('levels, rules, names');
  db.configCache.set('g4', legacy());
  ok('adding a level that exists replaces it', (await P.setLevel('g4', 'discord', 2, lv('rX', '1d', 86400e3))).existed === true && (await db.getConfig('g4')).paths.discord.levels[2].roleId === 'rX');
  r = await P.removeLevel('g4', 'discord', 2); cfg = await db.getConfig('g4');
  ok('removing a level also removes rules that start from or lead to it', cfg.paths.discord.levels[2] === undefined && cfg.paths.discord.escalation.thresholds[1] === undefined && cfg.paths.discord.escalation.thresholds[2] === undefined && r.removed.length === 2);
  ok('a rule needs both levels configured', (await P.addRule('g4', 'discord', { level: 1, threshold: 3 })).error?.includes('Level 2'));
  await P.setLevel('g4', 'discord', 2, lv('r2'));
  ok('a threshold rule is saved', !(await P.addRule('g4', 'discord', { level: 1, threshold: 4 })).error && (await db.getConfig('g4')).paths.discord.escalation.thresholds[1] === 4);
  ok('threshold must be 2 to 50', !!(await P.addRule('g4', 'discord', { level: 1, threshold: 1 })).error && !!(await P.addRule('g4', 'discord', { level: 1, threshold: 51 })).error);
  ok('a timeout rule creates a timeout-only target level if needed', (await P.addRule('g4', 'discord', { level: 5, threshold: 2, timeout: { ms: 3600e3, display: '1h' } })).error?.includes('Level 5'));
  await P.setLevel('g4', 'discord', 5, lv('r5')); await P.addRule('g4', 'discord', { level: 5, threshold: 2, timeout: { ms: 3600e3, display: '1h' } }); cfg = await db.getConfig('g4');
  ok('timeout rule stored against the target level', cfg.paths.discord.escalation.timeouts[6].threshold === 2 && cfg.paths.discord.levels[6].isTimeoutLevel === true);
  ok('cap can be set and removed', !(await P.setCap('g4', 'discord', 4)).error && (await db.getConfig('g4')).paths.discord.escalation.cap === 4 && !(await P.setCap('g4', 'discord', null)).error && (await db.getConfig('g4')).paths.discord.escalation.cap === undefined);
  ok('a level can be given a name, and the name is unique within the path (any case)', !(await P.setLevel('g4', 'discord', 1, { ...lv('r1'), name: 'Verbal' })).error && (await P.setLevel('g4', 'discord', 3, { ...lv('r3'), name: 'verbal' })).error?.includes('already exists') && (await P.setLevel('g4', 'discord', 1, { ...lv('r1'), name: 'VERBAL' })).existed === true);
  ok('a level with a blank name is rejected, and cannot be renamed to a taken name', !!(await P.setLevel('g4', 'discord', 3, { ...lv('r3'), name: '   ' })).error && !!(await P.renameLevel('g4', 'discord', 3, 'verbal')).error && !(await P.renameLevel('g4', 'discord', 3, 'Final warning')).error && (await db.getConfig('g4')).paths.discord.levels[3].name === 'Final warning' && (await db.getConfig('g4')).paths.discord.levels[3].roleId === 'r3');
  { const path = P.getPath(await db.getConfig('g4'), 'discord');
    ok('labels show the name and the number, or just the number', P.levelLabel(path, 3) === 'Final warning (Level 3)' && P.levelLabel(path, 2) === 'Level 2' && P.warnLabel({ level: 4, levelName: 'Ban soon' }) === 'Ban soon (Level 4)' && P.warnLabel({ level: 4 }) === 'Level 4');
    ok('a level is found by number, by "Level N", by name, or by the start of its name', P.resolveLevel(path, '3').level === 3 && P.resolveLevel(path, 'Level 3').level === 3 && P.resolveLevel(path, 'final warning').level === 3 && P.resolveLevel(path, 'fin').level === 3 && P.resolveLevel(path, 'VERBAL').level === 1);
    ok('a missing number or unknown name is an error, and a timeout-only step is not warnable', !!P.resolveLevel(path, '9').error && !!P.resolveLevel(path, 'nothing').error && !!P.resolveLevel(path, '').error && !!P.resolveLevel(path, '6').error);
    ok('autocomplete suggests by name, number and role, with the number as the value', P.levelChoices(path, 'ver')[0].value === '1' && P.levelChoices(path, '3')[0].name.includes('Final warning') && P.levelChoices(path, '').length === P.warnableLevels(path).length); }
  ok('a path that does not exist is reported, not crashed on', (await P.setLevel('g4', 'nope', 1, lv('r1'))).error?.includes('no longer exists'));

  console.log('the engine: same behaviour on an old config');
  db.activeWarnings.clear(); db.configCache.set('e1', legacy()); let w = world('e1');
  ok('1 of 3: counted, not escalated', (await warn(w, 'e1', 1)).success && (await esc(w, 'e1', 1))?.counted === true);
  await new Promise(r => setTimeout(r, 2)); await warn(w, 'e1', 1); await new Promise(r => setTimeout(r, 2)); await warn(w, 'e1', 1);
  const e3 = await esc(w, 'e1', 1);
  ok('3 of 3 at Level 1 escalates to Level 2 and gives the Level 2 role', e3.escalated && e3.nextLevel === 2 && w.added.at(-1) === 'r2');
  ok('warnings are stored with the path they belong to', [...db.activeWarnings.values()].every(x => x.pathId === 'discord' && x.pathName === 'Default path'));
  ok('a single-path server sees no Path field in the DM (nothing changes for existing servers)', w.sent.every(e => field(e, 'Path') === undefined));

  console.log('the engine: paths are independent');
  db.activeWarnings.clear(); db.configCache.set('e2', { paths: {
    discord: { name: 'Discord', emoji: '💬', levels: { 1: { ...lv('r1'), name: 'Verbal' }, 2: lv('r2') }, escalation: { thresholds: { 1: 2 } } },
    ingame: { name: 'In-game', emoji: '🎮', levels: { 1: lv('g1'), 2: lv('g2'), 3: lv('g3') }, escalation: { thresholds: { 1: 2, 2: 2 }, cap: 3 } } } });
  w = world('e2');
  await warn(w, 'e2', 1, { pathId: 'discord' }); await new Promise(r => setTimeout(r, 2));
  await warn(w, 'e2', 1, { pathId: 'ingame' });
  ok('one Level 1 on each path: neither escalates (strikes do not mix)', (await esc(w, 'e2', 1, { pathId: 'discord' })).counted && (await esc(w, 'e2', 1, { pathId: 'ingame' })).counted);
  ok('the right roles were given per path', w.added[0] === 'r1' && w.added[1] === 'g1');
  ok('a multi-path server shows the Path and the level name in the DM', field(w.sent[0], 'Path')?.includes('Discord') && field(w.sent[0], 'Warning Level') === 'Verbal (Level 1)' && field(w.sent[1], 'Path')?.includes('In-game') && [...db.activeWarnings.values()].some(x => x.levelName === 'Verbal'));
  await new Promise(r => setTimeout(r, 2)); await warn(w, 'e2', 1, { pathId: 'discord' });
  const d2 = await esc(w, 'e2', 1, { pathId: 'discord' });
  ok('the second Discord Level 1 escalates Discord only', d2.escalated && d2.nextLevel === 2 && d2.pathId === 'discord' && w.added.at(-1) === 'r2');
  { const c = await db.getConfig('e2'); ok('In-game still has exactly one at Level 1, Discord has two', W.countActive(c, 'e2', 'u1', 'ingame', 1) === 1 && W.countActive(c, 'e2', 'u1', 'discord', 1) === 2); }
  await new Promise(r => setTimeout(r, 2)); await warn(w, 'e2', 1, { pathId: 'ingame' }); const g2 = await esc(w, 'e2', 1, { pathId: 'ingame' });
  ok('In-game escalates with its own rule when its own count is reached', g2.escalated && w.added.at(-1) === 'g2');
  const keysBefore = db.activeWarnings.size; await new Promise(r => setTimeout(r, 2)); await warn(w, 'e2', 2, { pathId: 'ingame' }); await new Promise(r => setTimeout(r, 2)); await warn(w, 'e2', 2, { pathId: 'ingame' });
  const cap = await esc(w, 'e2', 2, { pathId: 'ingame' });
  ok('the level cap of a path is applied', cap.escalated && cap.nextLevel === 3 && cap.hitCap === true && (await esc(w, 'e2', 3, { pathId: 'ingame' })).atCap === true);
  ok('an old warning with no path counts toward the first path', (() => { db.activeWarnings.clear(); db.activeWarnings.set('e2-u1-1-0', { guildId: 'e2', userId: 'u1', level: 1 }); return true; })() && W.countActive(P.getPaths && { paths: { discord: {}, ingame: {} } }, 'e2', 'u1', 'discord', 1) === 1 && W.countActive({ paths: { discord: {}, ingame: {} } }, 'e2', 'u1', 'ingame', 1) === 0);

  console.log('the engine: timeout-only escalation levels now work (they never did)');
  db.activeWarnings.clear(); db.configCache.set('e3', { levels: { 1: lv('r1'), 2: { isTimeoutLevel: true, timeoutDurationMs: 3600e3, timeoutDisplay: '1h' } }, escalation: { thresholds: {}, timeouts: { 2: { threshold: 2, durationMs: 3600e3, durationDisplay: '1h' } } } });
  w = world('e3'); await warn(w, 'e3', 1); await new Promise(r => setTimeout(r, 2)); await warn(w, 'e3', 1);
  const t = await esc(w, 'e3', 1);
  ok('the second warning times the member out instead of failing on the missing role', t.escalated && t.timedOut && w.timeouts[0] === 3600e3 && t.role === null);
  ok('and no role was given for the timeout-only level', w.added.filter(x => x === 'undefined').length === 0 && w.added.length === 2);

  console.log('forecast for the confirmation screen');
  db.activeWarnings.clear(); db.configCache.set('e4', { levels: { 1: lv('r1'), 2: lv('r2') }, escalation: { thresholds: { 1: 3 } } });
  let fc = W.forecastEscalation(await db.getConfig('e4'), 'e4', 'u1', 'discord', 1);
  ok('first warning: 1 of 3, no escalation yet', fc.count === 1 && fc.threshold === 3 && fc.willEscalate === false);
  db.activeWarnings.set('e4-u1-1-a', { guildId: 'e4', userId: 'u1', level: 1 }); db.activeWarnings.set('e4-u1-1-b', { guildId: 'e4', userId: 'u1', level: 1 });
  fc = W.forecastEscalation(await db.getConfig('e4'), 'e4', 'u1', 'discord', 1);
  ok('with two already, the next one is 3 of 3 and escalates', fc.count === 3 && fc.willEscalate === true && fc.nextLevel === 2 && fc.nextConfigured === true);
  ok('no rule means no forecast', W.forecastEscalation(await db.getConfig('e4'), 'e4', 'u1', 'discord', 2) === null);

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 4).join('\n')); process.exit(1); });
