const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const S = SRC + ''; const P = require(S + 'paths');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const single = { levels: { 1: {}, 2: {} } };
const multi = { paths: { discord: { name: 'Discord', levels: {}, escalation: {}, offenses: [] }, ingame: { name: 'In-game', levels: {}, escalation: {}, offenses: [] } } };
const items = [{ level: 1, pathId: 'ingame' }, { level: 1, pathId: 'discord' }, { level: 1, pathId: 'discord' }, { level: 2 }, { level: 1, pathId: 'removed-path' }];
console.log('per-path counts for user info');
ok('single path: plain "Level N" lines, as before', P.levelCounts(single, [{ level: 1 }, { level: 1 }, { level: 2 }]).join('|') === 'Level 1: **2**|Level 2: **1**');
ok('several paths: grouped by path, in path order, then level', P.levelCounts(multi, items).join('|') === 'Discord, Level 1: **3**|Discord, Level 2: **1**|In-game, Level 1: **1**');
ok('old warnings and warnings on a removed path count toward the first path', P.levelCounts(multi, [{ level: 4 }, { level: 4, pathId: 'gone' }]).join('|') === 'Discord, Level 4: **2**');
ok('nothing gives no lines', P.levelCounts(multi, []).length === 0);
console.log('history entries that are not warnings');
const history = [{ type: 'warn', level: 1 }, { type: 'sting_remove', stingLevel: 'softban', reason: 'x' }, { type: 'timeout' }];
ok('a sting hit is not counted as a warning level (it used to show as "Level softban")', P.levelCounts(single, history.filter(e => typeof e.level === 'number')).join('|') === 'Level 1: **1**');
console.log(`\n${pass} checks passed`);
