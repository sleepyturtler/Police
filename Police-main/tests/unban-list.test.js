// /ban remove: every banned user is reachable, through up to 4 dropdowns per page and page buttons for the rest.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { EmbedBuilder } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const H = require(S + 'helpers'); const { buildUnbanList, UNBAN_PAGE_SIZE } = require(S + 'ui/embeds'); const { runBan } = require(S + 'commands/moderation'); const handler = require(S + 'component-handlers/moderation'); const V = require(S + 'ui/v2');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const E = (c, t) => new EmbedBuilder().setColor(c).setTitle(t).setTimestamp();
const bans = n => Array.from({ length: n }, (_, i) => ({ user: { id: String(100000000000000000n + BigInt(i)), tag: `user${String(i).padStart(4, '0')}#${i % 10}` }, reason: i % 3 ? `reason ${i}` : null }));
const menus = p => p.components.map(j).filter(r => r.components[0].type === 3), nav = p => p.components.map(j).find(r => r.components[0].type === 2);
const allIds = p => p.components.map(j).flatMap(r => r.components.map(c => c.custom_id));
const opts = p => menus(p).flatMap(r => r.components[0].options);
(async () => {
console.log('the list');
let l = buildUnbanList(bans(1), 'G'); ok('one banned user: one dropdown, no page buttons', menus(l).length === 1 && !nav(l) && opts(l).length === 1 && /1\*\* banned user\. /.test(j(l.embeds[0]).description));
l = buildUnbanList(bans(25), 'G'); ok('25 users still fit one dropdown', menus(l).length === 1 && opts(l).length === 25);
l = buildUnbanList(bans(26), 'G'); ok('the 26th user gets a second dropdown, as asked', menus(l).length === 2 && menus(l).map(r => r.components[0].options.length).join() === '25,1' && !nav(l));
l = buildUnbanList(bans(60), 'G'); ok('and a third and fourth as the list grows (25, 25, 10)', menus(l).map(r => r.components[0].options.length).join() === '25,25,10');
l = buildUnbanList(bans(100), 'G'); ok('100 users fill four dropdowns on one page, with no buttons needed', menus(l).length === 4 && opts(l).length === 100 && !nav(l) && l.pages === 1);
l = buildUnbanList(bans(101), 'G'); ok('101 users: four dropdowns plus Previous and Next buttons (5 rows, the most a message can have)', menus(l).length === 4 && l.components.length === 5 && l.pages === 2 && nav(l).components.map(c => c.label).join() === 'Previous,Next');
ok('the first page disables Previous, and the placeholders say which users each dropdown holds', nav(l).components[0].disabled === true && nav(l).components[1].disabled === false && menus(l).map(r => r.components[0].placeholder).join('|') === 'Banned users 1 to 25|Banned users 26 to 50|Banned users 51 to 75|Banned users 76 to 100');
const p2 = buildUnbanList(bans(101), 'G', 1); ok('the last page holds the remaining user, disables Next and numbers its dropdown from 101', opts(p2).length === 1 && nav(p2).components[1].disabled === true && nav(p2).components[0].disabled === false && menus(p2)[0].components[0].placeholder === 'Banned users 101 to 101' && /page 2 of 2/.test(j(p2.embeds[0]).description));
const big = bans(1000); const pages = Array.from({ length: 10 }, (_, k) => buildUnbanList(big, 'G', k)); const seen = pages.flatMap(opts).map(o => o.value);
ok('1000 users: every one is on exactly one of the 10 pages', pages.every(x => x.pages === 10) && seen.length === 1000 && new Set(seen).size === 1000);
ok('the users are sorted by name, so the pages do not shuffle between clicks', (() => { const tags = pages.flatMap(opts).map(o => o.label); return tags.every((t, i) => !i || tags[i - 1].toLowerCase() <= t.toLowerCase()); })() && JSON.stringify(buildUnbanList([...big].reverse(), 'G', 3).components.map(j)) === JSON.stringify(buildUnbanList(big, 'G', 3).components.map(j)));
ok('every custom id is unique and fits Discord\'s limit, on every page', pages.every(x => { const ids = allIds(x); return new Set(ids).size === ids.length && ids.every(id => id.length <= 100); }));
ok('every option has a name, the user id as its value, and the reason (or a note) in its description, all within Discord\'s limits', pages.flatMap(opts).every(o => o.label.length > 0 && o.label.length <= 100 && /^\d+$/.test(o.value) && o.description.length <= 100 && o.description.startsWith(o.value)) && opts(buildUnbanList(bans(2), 'G')).some(o => /No reason provided/.test(o.description)) && opts(buildUnbanList([{ user: { id: '1', tag: 'x#1' }, reason: 'r'.repeat(300) }], 'G'))[0].description.length === 100);
ok('a page number outside the list is brought back inside it', buildUnbanList(bans(101), 'G', 99).page === 1 && buildUnbanList(bans(101), 'G', -3).page === 0 && buildUnbanList(bans(101), 'G', NaN).page === 0);
ok('a screen with the most dropdowns still converts to a valid Components V2 message', (() => { const q = V.toV2Payload(buildUnbanList(bans(101), 'G')); return q.components.length === 6 && JSON.stringify(q.components.map(j)).match(/"type":/g).length <= 40; })());

console.log('fetching every ban');
const server = n => { const all = bans(n); const calls = []; return { calls, all, bans: { fetch: async o => { calls.push(o); const after = o?.after ? BigInt(o.after) : -1n; return new Map(all.filter(b => BigInt(b.user.id) > after).slice(0, o?.limit ?? 1000).map(b => [b.user.id, b])); } } }; };
let sv = server(2500); let got = await H.fetchAllBans(sv); ok('more than 1000 bans are fetched by paging with "after" until a short page', got.length === 2500 && new Set(got.map(b => b.user.id)).size === 2500 && sv.calls.length === 3 && sv.calls[0].limit === 1000 && sv.calls[0].after === undefined && sv.calls[1].after === sv.all[999].user.id);
sv = server(1000); got = await H.fetchAllBans(sv); ok('exactly 1000 costs one extra request that comes back empty', got.length === 1000 && sv.calls.length === 2);
sv = server(40); got = await H.fetchAllBans(sv); ok('a small list is a single request', got.length === 40 && sv.calls.length === 1);
sv = server(30000); got = await H.fetchAllBans(sv, 3); ok('a huge list is capped by the page limit instead of looping forever', got.length === 3000 && sv.calls.length === 3);
ok('a failed request is an error for the caller to handle', await H.fetchAllBans({ bans: { fetch: async () => { throw new Error('Missing Permissions'); } } }).then(() => false, e => /Missing/.test(e.message)));

console.log('the /ban remove command');
const run = async (n, opts2 = {}) => { const replies = [], edits = []; const g = { id: 'G1', name: 'G', ...(opts2.guildExtra ?? {}), bans: opts2.bans ?? server(n).bans, members: { me: { permissions: { has: () => true } }, cache: new Map() }, channels: { cache: new Map() } }; db.configCache.set('G1', {});
  const interaction = { guild: g, user: { id: 'm', tag: 'm#1' }, deferred: false, deferReply: async () => {}, editReply: async p => edits.push(p), options: { getSubcommand: () => 'remove' } };
  await runBan({ interaction, guildId: 'G1', E, reply: async p => replies.push(typeof p === 'string' ? { content: p } : p) }); return { replies, edits }; };
let r = await run(0); ok('no bans says so', /no banned users/.test(r.replies[0].content) && !r.edits.length);
r = await run(130); ok('130 bans show 4 dropdowns and the page buttons in one reply', r.edits.length === 1 && menus(r.edits[0]).length === 4 && !!nav(r.edits[0]) && /130\*\* banned users/.test(j(r.edits[0].embeds[0]).description));
r = await run(5, { bans: { fetch: async () => { throw new Error('Missing Permissions'); } } }); ok('if the list cannot be loaded it says there are no bans to show rather than crashing', /no banned users/.test(r.replies[0].content));

console.log('the page buttons and dropdowns');
const click = async (id, n, { perms = true, fail = false } = {}) => { const out = { replies: [], edits: [], deferred: 0 }; const s = server(n); const g = { id: 'G1', bans: fail ? { fetch: async () => { throw new Error('x'); } } : s.bans };
  const i = { customId: id, guild: g, member: { permissions: { has: () => perms }, roles: { cache: new Map() } }, isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, deferUpdate: async () => { out.deferred++; }, editReply: async p => out.edits.push(p), reply: async p => out.replies.push(p) };
  await handler.handle(i); return out; };
ok('the handler claims the page buttons and the dropdowns', handler.matches({ customId: 'unban_page_1_G1', isStringSelectMenu: () => false, isModalSubmit: () => false, isButton: () => true }) && handler.matches({ customId: 'unban_select_G1_0_2', isStringSelectMenu: () => true, isModalSubmit: () => false, isButton: () => false }));
let c = await click('unban_page_1_G1', 130); ok('Next shows page 2 with the rest of the users, fetched fresh', c.deferred === 1 && menus(c.edits[0]).length === 2 && opts(c.edits[0]).length === 30 && /page 2 of 2/.test(j(c.edits[0].embeds[0]).description));
c = await click('unban_page_0_G1', 130); ok('Previous goes back to page 1', opts(c.edits[0]).length === 100 && nav(c.edits[0]).components[0].disabled === true);
c = await click('unban_page_1_G1', 130, { perms: false }); ok('someone without access is refused and nothing is shown', /No permission/.test(c.replies[0].content) && !c.edits.length && c.deferred === 0);
c = await click('unban_page_1_G1', 0); ok('if everyone was unbanned in the meantime it says so', /no banned users/.test(c.edits[0].content) && !c.edits[0].components.length);
c = await click('unban_page_1_G1', 130, { fail: true }); ok('if the list cannot be loaded it says so and removes the stale controls', /Could not load/.test(c.edits[0].content) && !c.edits[0].components.length);
c = await click('unban_page_9_G1', 130); ok('a page that no longer exists (people were unbanned) shows the last one', c.edits[0].components.length > 0 && /page 2 of 2/.test(j(c.edits[0].embeds[0]).description));
const modals = []; await handler.handle({ customId: 'unban_select_G1_0_3', values: ['100000000000000077'], guild: { id: 'G1' }, member: { permissions: { has: () => true }, roles: { cache: new Map() } }, isStringSelectMenu: () => true, isButton: () => false, isModalSubmit: () => false, showModal: async m => modals.push(m.toJSON()) });
ok('choosing someone in any dropdown, the fourth included, opens the unban pop-up for that user', modals.length === 1 && modals[0].custom_id === 'unban_modal_100000000000000077');
console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
