const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection } = require('discord.js');
const H = require(SRC + 'helpers');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const now = Date.now(); const err = code => Object.assign(new Error('API error ' + code), { code });
// newest-first history; each message can be deleted individually and records it
function chan(msgs, { bulk = 'ok', badIds = new Set(), id = 'c' } = {}) {
  const deleted = new Set();
  const wrap = m => ({ ...m, delete: async () => { if (badIds.has(m.id)) throw err(50021); if (deleted.has(m.id)) throw err(10008); deleted.add(m.id); } });
  const all = msgs.map(wrap);
  return { id, deleted, fetches: 0,
    messages: { fetch: async ({ before } = {}) => { const c = chan.cur; const i = before ? all.findIndex(m => m.id === before) + 1 : 0; const out = new Collection(all.slice(i, i + 100).map(m => [m.id, m])); (chan.counter ??= {}); return out; } },
    bulkDelete: async batch => { if (bulk === 'perm') throw err(50013); if (bulk === 'refuse') throw err(50034); const done = new Collection(); for (const m of batch) { if (badIds.has(m.id)) continue; deleted.add(m.id); done.set(m.id, m); } return done; } };
}
const mk = (id, ageH, author = 'u') => ({ id, author: { id: author }, createdTimestamp: now - ageH * 3600e3 });
(async () => {
  console.log('failures are counted honestly');
  let c = chan(Array.from({ length: 5 }, (_, i) => mk('m' + i, i + 1)), { bulk: 'perm' }), st = {};
  let n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, stats: st });
  ok('a permission error deletes nothing and says so (was: "5 deleted")', n === 0 && st.failed === 5 && /API error 50013/.test(st.error));
  c = chan(Array.from({ length: 6 }, (_, i) => mk('m' + i, i + 1)), { bulk: 'refuse', badIds: new Set(['m2']) }); st = {};
  n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, stats: st });
  ok('when Discord refuses a whole batch, the rest are retried one by one (5 of 6, 1 failed)', n === 5 && st.failed === 1 && c.deleted.size === 5);
  c = chan(Array.from({ length: 4 }, (_, i) => mk('m' + i, i + 1)), { bulk: 'refuse' }); st = {};
  n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, stats: st });
  ok('a refused batch with nothing wrong with the messages deletes all of them individually', n === 4 && st.failed === 0);
  const calls = []; c = chan([mk('a', 1), mk('b', 2)]); const origBulk = c.bulkDelete; c.bulkDelete = async b => { const r = await origBulk(b); r.delete('a'); return r; }; st = {};
  n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, stats: st });
  ok('messages already deleted by someone else are not counted or reported as failures', n === 1 && st.failed === 0);

  console.log('older than 14 days');
  c = chan(Array.from({ length: 5 }, (_, i) => mk('o' + i, 24 * 20 + i))); st = {};
  n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 30 * 86400e3, stats: st });
  ok('five messages 20 days old are now deleted one at a time (was: skipped silently)', n === 5 && st.oldDeleted === 5 && c.deleted.size === 5);
  c = chan(Array.from({ length: 5 }, (_, i) => mk('o' + i, 24 * 20 + i))); st = {};
  n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 30 * 86400e3, stats: st, budget: { old: 2 } });
  ok('the per-run budget caps it and the rest are reported as left', n === 2 && st.tooOld === 3);
  c = chan([mk('f1', 2), mk('f2', 5), mk('o1', 24 * 20), mk('o2', 24 * 21)]); st = {};
  n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 30 * 86400e3, stats: st });
  ok('recent messages go in bulk and older ones individually in the same run', n === 4 && st.oldDeleted === 2);
  c = chan(Array.from({ length: 10 }, (_, i) => mk('x' + i, i + 1)));
  n = await H.bulkDeleteInRange(c, { maxCount: 3 });
  ok('maxCount is respected', n === 3);

  console.log('busy channels');
  const busy = Array.from({ length: 3000 }, (_, i) => mk('b' + i, i / 125, i === 2500 ? 'u' : 'other')); st = {};
  c = chan(busy); n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, maxPages: 50, stats: st });
  ok('a spammer message 2,500 messages back is reached with the new 50 page cap (was: 0 with 10)', n === 1 && !st.capped);
  c = chan(busy); st = {}; n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, maxPages: 10, stats: st });
  ok('when the cap IS hit, it is reported instead of silent', n === 0 && st.capped === true);
  c = chan(busy); st = {}; n = await H.bulkDeleteInRange(c, { userId: 'u', since: now - 86400e3, deadline: Date.now() - 1, stats: st });
  ok('an expired deadline stops the scan and is reported', st.capped === true);

  console.log('sweeping many channels');
  const mkc = (id, o) => chan(Array.from({ length: 3 }, (_, i) => mk(id + i, i + 1)), { id, ...o });
  const chans = [mkc('c1'), mkc('c2', { bulk: 'perm' }), mkc('c3'), mkc('c4'), mkc('c5'), mkc('c6')];
  let out = await H.purgeChannels(chans, { userId: 'u', since: now - 86400e3, concurrency: 3 });
  ok('totals add up: 5 good channels x 3 messages', out.deleted === 15 && out.scanned === 6 && out.affected === 5);
  ok('the channel that refused is listed as an error, with 3 failed', out.errors.length === 1 && out.errors[0].id === 'c2' && out.failed === 3);
  out = await H.purgeChannels([mkc('d1'), mkc('d2'), mkc('d3')], { userId: 'u', since: now - 86400e3, deadline: Date.now() - 1 });
  ok('channels not reached before the deadline are listed as skipped', out.skipped.length === 3 && out.deleted === 0);
  let active = 0, peak = 0; const slow = id => { const c = mkc(id); const f = c.messages.fetch; c.messages.fetch = async a => { active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 20)); active--; return f(a); }; return c; };
  await H.purgeChannels([1, 2, 3, 4, 5, 6, 7, 8].map(i => slow('s' + i)), { userId: 'u', since: now - 86400e3, concurrency: 4 });
  ok(`channels really are swept in parallel, never more than 4 at once (peak ${peak})`, peak > 1 && peak <= 4);
  out = await H.purgeChannels([mkc('e1')], { userId: 'u', since: now - 86400e3 }); 
  ok('a clean run has no notes', H.purgeNotes(out).length === 0);

  console.log('the count is what was deleted, even when discord.js hands back nothing');
  // discord.js returns an EMPTY collection when exactly one message is bulk-deleted and it is not cached, although the delete worked.
  // A spam bot posting once in each of 20 channels used to show "0 deleted".
  const realistic = (id, n) => { const c = chan(Array.from({ length: n }, (_, i) => mk(id + i, i + 1)), { id }); const orig = c.bulkDelete; c.bulkDelete = async batch => { const r = await orig(batch); return batch.length === 1 ? new Collection() : r; }; return c; };
  out = await H.purgeChannels(Array.from({ length: 20 }, (_, k) => realistic('one' + k, 1)), { userId: 'u', since: now - 86400e3 });
  ok('one message in each of 20 channels counts as 20 deleted, not 0', out.deleted === 20 && out.affected === 20 && out.failed === 0);
  out = await H.purgeChannels([realistic('mix1', 1), realistic('mix2', 7), realistic('mix3', 1), realistic('mix4', 12)], { userId: 'u', since: now - 86400e3 });
  ok('a mix of single and batched deletions adds up (1 + 7 + 1 + 12 = 21)', out.deleted === 21);
  const solo = {}; const soloN = await H.bulkDeleteInRange(realistic('solo', 1), { userId: 'u', since: now - 86400e3, stats: solo });
  ok('a single message deleted on its own is counted as 1', soloN === 1 && solo.deleted === 1 && solo.failed === 0);

  console.log('notes');
  const notes = H.purgeNotes({ failed: 2, tooOld: 7, oldDeleted: 3, capped: [{ id: '1' }], errors: [{ id: '2' }], skipped: [{ id: '3' }, { id: '4' }] }, '`/messages purge`');
  const txt = notes.join('\n');
  ok('notes cover permissions, failures, scan limit, time limit, old messages and how to finish', /missing permissions/.test(txt) && /2 messages could not/.test(txt) && /scan limit/.test(txt) && /time limit/.test(txt) && /deleted one at a time/.test(txt) && /left \(limit of 200/.test(txt) && /To finish, run `\/messages purge`/.test(txt));
  ok('no em dashes in the notes', !/\u2014/.test(txt));
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 3).join('\n')); process.exit(1); });
