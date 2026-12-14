const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const R = require(S + 'reasons'); const C = require(S + 'constants');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const texts = async g => (await db.getConfig(g)).reasons.map(r => r.text);
(async () => {
  console.log('the examples');
  db.configCache.set('a', { levels: {} });
  let list = R.reasonList(await db.getConfig('a'));
  ok('a server that never touched reasons gets exactly two examples, as ordinary entries with ids', list.length === 2 && list.map(r => r.text).join() === R.EXAMPLE_REASONS.join() && list.every(r => /^r\d+$/.test(r.id)));
  ok('reading again does not duplicate them', R.reasonList(await db.getConfig('a')).length === 2);
  ok('every example fits an autocomplete value (100 characters)', R.EXAMPLE_REASONS.every(t => t.length <= 100));

  console.log('adding');
  let r = await R.addReasons('a', ['  Advertising  ', 'spamming', '', 'Raiding\x00 servers', 'ADVERTISING']);
  ok('texts are tidied, blanks skipped, duplicates skipped in any case', r.added.join() === 'Advertising,Raiding servers' && r.skipped.join() === 'spamming,ADVERTISING' && (await texts('a')).join() === 'Spamming,Harassing other members,Advertising,Raiding servers');
  ok('new reasons get fresh ids', (await db.getConfig('a')).reasons.map(x => x.id).join() === 'r1,r2,r3,r4');
  r = await R.addReasons('a', ['x'.repeat(300)]); ok('a reason is cut to 100 characters', (await texts('a')).at(-1).length === 100);
  r = await R.addReasons('a', ['   ', '\n']); ok('adding only blanks is an error that says so', /at least one reason/.test(r.error));
  r = await R.addReasons('a', ['spamming']); ok('adding only duplicates is an error that says so', /already exist/.test(r.error));
  db.configCache.set('b', { reasons: [] });
  r = await R.addReasons('b', Array.from({ length: C.MAX_REASONS + 4 }, (_, k) => 'Reason ' + k));
  ok(`the list is capped at ${C.MAX_REASONS}, and the overflow is counted`, (await texts('b')).length === C.MAX_REASONS && r.full === 4 && r.added.length === C.MAX_REASONS);
  r = await R.addReasons('b', ['One more']); ok('a full list refuses and says the limit', /at most/.test(r.error) && (await texts('b')).length === C.MAX_REASONS);

  console.log('editing and removing');
  r = await R.editReason('a', 'r1', 'Spam or ads'); ok('a reason (even an example) can be rewritten, keeping its id', r.before === 'Spamming' && (await db.getConfig('a')).reasons[0].id === 'r1' && (await texts('a'))[0] === 'Spam or ads');
  ok('keeping the same text is allowed (case change only)', !(await R.editReason('a', 'r1', 'SPAM OR ADS')).error);
  ok('another reason\'s text is refused', /already exists/.test((await R.editReason('a', 'r1', 'advertising')).error));
  ok('an empty text is refused', /cannot be empty/.test((await R.editReason('a', 'r1', '  ')).error));
  ok('a missing id is reported', /no longer exists/.test((await R.editReason('a', 'r99', 'x')).error));
  r = await R.removeReason('a', 'r2'); ok('a reason (even an example) can be removed', r.text === 'Harassing other members' && !(await texts('a')).includes('Harassing other members'));
  ok('removing it again is reported', /no longer exists/.test((await R.removeReason('a', 'r2')).error));
  r = await R.addReasons('a', ['Fresh']); ok('a removed id is not handed straight to a new reason', (await db.getConfig('a')).reasons.at(-1).id === 'r6' || (await db.getConfig('a')).reasons.at(-1).id !== 'r2');
  for (const x of [...(await db.getConfig('a')).reasons]) await R.removeReason('a', x.id);
  ok('removing everything leaves an empty list that stays empty (the examples do not come back)', (await texts('a')).length === 0 && R.reasonList(await db.getConfig('a')).length === 0);

  console.log('autocomplete');
  db.configCache.set('c', { reasons: [{ id: 'r1', text: 'Spam in chat' }, { id: 'r2', text: 'Posting spam links' }, { id: 'r3', text: 'Harassment' }] });
  let ch = R.reasonChoices(await db.getConfig('c'), '');
  ok('no query lists everything, name and value both being the text (so free text and picks look the same)', ch.length === 3 && ch.every(x => x.name === x.value));
  ch = R.reasonChoices(await db.getConfig('c'), 'SPAM'); ok('a query matches anywhere in the text, any case, earliest match first', ch.map(x => x.value).join() === 'Spam in chat,Posting spam links');
  ok('nothing matching gives nothing', R.reasonChoices(await db.getConfig('c'), 'zzz').length === 0);
  db.configCache.set('d', { reasons: Array.from({ length: 40 }, (_, k) => ({ id: 'r' + k, text: 'Reason ' + k })) });
  ok('at most 25 suggestions (Discord\'s limit)', R.reasonChoices(await db.getConfig('d'), '').length === 25);
  ok('a server with no stored reasons is offered the examples', R.reasonChoices({}, '').map(x => x.value).join() === R.EXAMPLE_REASONS.join());
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
