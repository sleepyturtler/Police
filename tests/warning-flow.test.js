const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection, PermissionFlagsBits: PF } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const V = require(S + 'ui/v2'); const F = require(S + 'warnflow'); const { runWarningGive } = require(S + 'commands/warning');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const lv = (roleId, dur = '7d', name) => ({ ...(name ? { name } : {}), roleId, roleName: roleId, durationMs: 7 * 86400e3, isForever: false, durationDisplay: dur });
const count = c => { const x = j(c); let n = 1; for (const k of x.components ?? []) n += count(k); if (x.accessory) n++; if (x.items) n += x.items.length; return n; };
const textLen = c => { const x = j(c); return (x.type === 10 ? x.content.length : 0) + (x.components ?? []).reduce((a, k) => a + textLen(k), 0); };
const budget = p => { const v = V.toV2Payload(p); return { comps: v.components.reduce((a, c) => a + count(c), 0), chars: v.components.reduce((a, c) => a + textLen(c), 0) }; };
const fieldsOf = e => Object.fromEntries((j(e).fields ?? []).map(f => [f.name, f.value]));

let gid = 0;
function world({ paths = 2, role = true } = {}) {
  const id = 'G' + (++gid), logs = [], sent = [], added = [];
  const roles = new Map(['r1', 'r2', 'g1', 'g2'].map(r => [r, { id: r, name: r, position: 1, toString: () => `<@&${r}>` }]));
  if (!role) roles.delete('g2');
  const logCh = { send: async p => { logs.push(j(p.embeds[0])); return { id: 'm' }; } };
  const target = { id: 'T1', roles: { add: async r => added.push(r.id) }, timeout: async () => {}, user: null };
  const user = { id: 'T1', tag: 'target#1', toString: () => '<@T1>', send: async p => { sent.push(j(p.embeds[0])); } }; target.user = user;
  const guild = { id, name: 'Guild', roles: { cache: roles }, channels: { cache: new Map([['log', logCh]]) }, members: { me: { roles: { highest: { position: 10 } }, permissions: { has: () => true } }, fetch: async x => (x === 'T1' ? target : null) } };
  const cfg = paths === 2 ? { logChannelId: 'log', paths: {
      discord: { name: 'Discord', emoji: '💬', description: 'On Discord', levels: { 1: lv('r1', '7d', 'Verbal'), 2: lv('r2', '7d', 'Final warning') }, escalation: { thresholds: { 1: 3 } } },
      ingame: { name: 'In-game', emoji: '🎮', description: 'In the game', levels: { 1: lv('g1', '7d', 'Warning'), 2: lv('g2', '7d', 'Strike') }, escalation: { thresholds: { 1: 2 } } } } }
    : { logChannelId: 'log', levels: { 1: lv('r1'), 2: lv('r2') }, escalation: { thresholds: { 1: 3 } } };
  db.configCache.set(id, cfg);
  return { id, guild, logs, sent, added, user, target };
}
const mod = { id: 'M1', tag: 'mod#1', toString: () => '<@M1>' };
const modMember = { permissions: { has: () => true }, roles: { cache: new Map() } };
function click(w, flowId, action, { values, user = mod, member = modMember, fields } = {}) {
  const calls = []; const i = { customId: `wf:${flowId}:${action}`, user, guild: w.guild, member, values, fields, calls, isFromMessage: () => true, isMessageComponent: () => true,
    update: async p => calls.push(['update', p]), reply: async p => calls.push(['reply', p]), showModal: async m => calls.push(['modal', m]), deferUpdate: async () => calls.push(['defer']), editReply: async p => calls.push(['edit', p]) };
  return i;
}
const last = i => i.calls.at(-1)[1];
async function start(w, { pathId = null, reason = null, flowId = 'F' + Math.random().toString(36).slice(2, 8) } = {}) {
  const out = []; const ctx = { interaction: { id: flowId, user: mod, channel: { id: 'chan' } }, guildId: w.id, reply: async p => out.push(p) };
  await F.startFlow(ctx, { user: w.user, member: w.target, pathId, reason }); return { flowId, first: out[0] };
}
const run = async (w, flowId, action, o) => { const i = click(w, flowId, action, o); await F.handleFlow(i); return i; };
const titleOf = p => j(p.embeds[0]).title;

(async () => {
  console.log('starting the flow');
  let w = world(); let { flowId, first } = await start(w);
  ok('a server with two paths starts at "which path?" with a menu of both', F.flows.get(flowId).step === 'path' && j(first.components[0]).components[0].options.length === 2);
  ok('the reply is ephemeral', first.flags.includes(64));
  let w1 = world({ paths: 1 }); const s1 = await start(w1);
  ok('a single-path server skips the path step and starts at the level step', F.flows.get(s1.flowId).step === 'level' && F.flows.get(s1.flowId).pathId === 'discord');

  console.log('path, level, reason, confirm');
  let i = await run(w, flowId, 'path', { values: ['ingame'] });
  ok('choosing a path moves to the level step, which shows each level by name and number', F.flows.get(flowId).step === 'level' && j(last(i).components[0]).components[0].options.map(o => o.label).join() === 'Warning (Level 1),Strike (Level 2)');
  ok('each level option also shows its role and duration', j(last(i).components[0]).components[0].options[1].description === 'g2, 7d');
  i = await run(w, flowId, 'level', { values: ['2'] });
  ok('choosing a level moves to the reason step with the default reason', F.flows.get(flowId).step === 'reason' && F.flows.get(flowId).level === 2 && F.flows.get(flowId).reason === 'No reason provided');
  ok('the reason step offers the premade reasons in a menu, plus Write my own and Continue', j(last(i).components[0]).components[0].options.map(o => o.label).join() === 'Spamming,Harassing other members' && j(last(i).components[1]).components.map(c => c.custom_id.split(':')[2]).join() === 'details,continue,back,cancel');
  i = await run(w, flowId, 'reason', { values: ['r1'] });
  ok('picking a premade reason uses its text and goes straight to the confirmation', F.flows.get(flowId).step === 'confirm' && F.flows.get(flowId).reason === 'Spamming');
  const conf = fieldsOf(last(i).embeds[0]);
  ok('the confirmation shows path, level name, role, duration and reason', /In-game/.test(conf.Path) && conf.Level === 'Strike (Level 2)' && /g2/.test(conf.Role) && conf.Duration === '7d' && conf.Reason === 'Spamming');
  ok('and the existing warnings on the path and an escalation line', conf['Active warnings on In-game'] === 'None' && /No escalation rule applies/.test(conf.Escalation));
  i = await run(w, flowId, 'confirm');
  const result = i.calls.find(c => c[0] === 'edit')[1];
  ok('confirming issues the warning and shows a red "Warning Issued"', titleOf(result) === 'Warning Issued' && j(result.embeds[0]).color === 0xff0000 && result.components.length === 0);
  const stored = [...db.activeWarnings.values()].filter(x => x.guildId === w.id);
  ok('it was stored on the In-game path at Level 2 with the level name, and no offense', stored.length === 1 && stored[0].pathId === 'ingame' && stored[0].level === 2 && stored[0].levelName === 'Strike' && stored[0].offense === undefined && stored[0].reason === 'Spamming' && w.added[0] === 'g2');
  ok('the member got a DM with the path and the level name', fieldsOf({ toJSON: () => w.sent[0] })['Warning Level'] === 'Strike (Level 2)' && /In-game/.test(fieldsOf({ toJSON: () => w.sent[0] }).Path));
  ok('the mod log has a Warning Issued entry with level name, path and reason', w.logs[0].title === 'Warning Issued' && w.logs[0].fields.some(f => f.name === 'Level' && f.value === 'Strike (Level 2)') && w.logs[0].fields.some(f => f.name === 'Reason' && f.value === 'Spamming'));
  ok('the flow is gone afterwards', !F.flows.has(flowId));

  console.log('it cannot be used twice');
  i = await run(w, flowId, 'confirm');
  ok('clicking Confirm again says the flow ended and issues nothing', titleOf(last(i)) === 'Warning Flow Expired' && [...db.activeWarnings.values()].filter(x => x.guildId === w.id).length === 1);
  w = world(); ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] }); await run(w, flowId, 'level', { values: ['1'] }); await run(w, flowId, 'continue');
  const [a, b] = await Promise.all([run(w, flowId, 'confirm'), run(w, flowId, 'confirm')]);
  ok('two Confirm clicks arriving at the same instant issue exactly one warning', [...db.activeWarnings.values()].filter(x => x.guildId === w.id).length === 1 && w.added.length === 1);
  ok('the second click is told the flow ended', [a, b].some(x => x.calls.some(c => c[0] === 'update' && titleOf(c[1]) === 'Warning Flow Expired')));

  console.log('only the moderator who started it');
  w = world(); ({ flowId } = await start(w));
  i = await run(w, flowId, 'path', { values: ['discord'], user: { id: 'OTHER' } });
  ok('someone else clicking is refused and the flow is untouched', /not your/.test(last(i).content) && F.flows.get(flowId).step === 'path');
  i = await run(w, flowId, 'path', { values: ['discord'], member: { permissions: { has: () => false }, roles: { cache: new Map() } } });
  ok('losing the permission mid-flow is refused', /permission/.test(last(i).content) && F.flows.get(flowId).step === 'path');
  const other = world(); i = click(other, flowId, 'path', { values: ['discord'] }); await F.handleFlow(i);
  ok('a click from a different server is refused', /permission|not your/.test(last(i).content));
  i = await run(w, flowId, 'cancel');
  ok('Cancel ends it and says nothing was issued', titleOf(last(i)) === 'Warning Cancelled' && !F.flows.has(flowId));
  i = await run(w, flowId, 'path', { values: ['discord'] });
  ok('a click after that says the flow ended', titleOf(last(i)) === 'Warning Flow Expired');

  console.log('going back and the other routes');
  w = world(); ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] });
  i = await run(w, flowId, 'level', { values: ['1'] });
  ok('picking a level goes to the reason step with the default reason', F.flows.get(flowId).step === 'reason' && F.flows.get(flowId).level === 1 && F.flows.get(flowId).reason === 'No reason provided');
  await run(w, flowId, 'continue'); ok('Continue keeps the reason and goes to the confirmation', F.flows.get(flowId).step === 'confirm' && F.flows.get(flowId).reason === 'No reason provided');
  await run(w, flowId, 'back'); ok('Back from the confirmation returns to the reason step', F.flows.get(flowId).step === 'reason');
  await run(w, flowId, 'back'); ok('Back again returns to the level step', F.flows.get(flowId).step === 'level');
  await run(w, flowId, 'back'); ok('and again to the path step', F.flows.get(flowId).step === 'path');
  ok('a locked path (given as an option) has no Back to the path menu', await (async () => { const x = world(); const s = await start(x, { pathId: 'ingame' }); return F.flows.get(s.flowId).step === 'level' && !j((await F.render(F.flows.get(s.flowId))).components.at(-1)).components.some(c => /back$/.test(c.custom_id)); })());
  w = world(); ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] }); await run(w, flowId, 'level', { values: ['1'] });
  db.configCache.get(w.id).reasons = [{ id: 'r9', text: 'Only one' }]; i = await run(w, flowId, 'reason', { values: ['r1'] });
  ok('a premade reason that was removed mid-flow is refused with a note, and the flow stays', F.flows.get(flowId).step === 'reason' && /no longer exists/.test(j(last(i).embeds[0]).description));
  w = world(); db.configCache.get(w.id).reasons = []; ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] }); i = await run(w, flowId, 'level', { values: ['1'] });
  ok('with no premade reasons the step has no menu, only the buttons, and says where to add them', j(last(i).components[0]).components.every(c => c.type === 2) && /config warnings/.test(j(last(i).embeds[0]).description));

  console.log('the reason pop-up');
  w = world(); ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] }); await run(w, flowId, 'level', { values: ['1'] }); await run(w, flowId, 'reason', { values: ['r1'] });
  i = await run(w, flowId, 'details');
  const m = i.calls[0][1].toJSON();
  ok('Write my own opens a pop-up with the current reason filled in', i.calls[0][0] === 'modal' && m.custom_id === `wf:${flowId}:modal` && m.components[0].components[0].value === 'Spamming');
  i = await run(w, flowId, 'modal', { fields: { getTextInputValue: () => 'Posted\x00 invites in 3 channels' } });
  ok('submitting it sets a cleaned reason and moves to the confirmation', F.flows.get(flowId).reason === 'Posted invites in 3 channels' && F.flows.get(flowId).step === 'confirm');
  i = await run(w, flowId, 'modal', { fields: { getTextInputValue: () => '   ' } });
  ok('an empty pop-up keeps the existing reason', F.flows.get(flowId).reason === 'Posted invites in 3 channels');
  w = world(); ({ flowId } = await start(w, { reason: 'My own reason' })); await run(w, flowId, 'path', { values: ['discord'] }); await run(w, flowId, 'level', { values: ['1'] });
  ok('a reason given up front is kept, and shown on the reason step', F.flows.get(flowId).reason === 'My own reason' && /My own reason/.test(j((await F.render(F.flows.get(flowId))).embeds[0]).description));

  console.log('escalation forecast and edge cases');
  w = world(); db.activeWarnings.set(`${w.id}-T1-1-a`, { guildId: w.id, userId: 'T1', level: 1, pathId: 'discord' }); db.activeWarnings.set(`${w.id}-T1-1-b`, { guildId: w.id, userId: 'T1', level: 1, pathId: 'discord' });
  ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] }); await run(w, flowId, 'level', { values: ['1'] }); i = await run(w, flowId, 'continue');
  const cf = fieldsOf(last(i).embeds[0]);
  ok('with two at Level 1 already, the confirmation warns this one escalates, by name', /3 of 3/.test(cf.Escalation) && /escalates them to Final warning \(Level 2\)/.test(cf.Escalation) && cf['Active warnings on Discord'] === 'Verbal (Level 1) x2');
  i = await run(w, flowId, 'confirm');
  ok('the escalation is shown on the result, by name', /Final warning \(Level 2\)/.test(fieldsOf(i.calls.find(c => c[0] === 'edit')[1].embeds[0]).Escalation));
  const esc = w.logs.find(x => x.title === 'Warning Auto-Escalated');
  ok('and it is written to the mod log as its own entry', !!esc && esc.fields.find(f => f.name === 'From').value === 'Verbal (Level 1)' && esc.fields.find(f => f.name === 'To').value === 'Final warning (Level 2)' && w.added.includes('r2'));
  const wi = world(); db.activeWarnings.set(`${wi.id}-T1-1-x`, { guildId: wi.id, userId: 'T1', level: 1, pathId: 'discord' });
  ({ flowId } = await start(wi)); await run(wi, flowId, 'path', { values: ['ingame'] }); await run(wi, flowId, 'level', { values: ['2'] }); i = await run(wi, flowId, 'continue');
  ok('warnings on the other path are not counted in the preview', fieldsOf(last(i).embeds[0])['Active warnings on In-game'] === 'None');
  w = world({ role: false }); ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['ingame'] }); await run(w, flowId, 'level', { values: ['2'] }); await run(w, flowId, 'continue');
  i = await run(w, flowId, 'confirm');
  ok('a role that was deleted mid-flow fails cleanly, issues nothing and lets you go back', /no longer exists/.test(j(i.calls.find(c => c[0] === 'edit')[1].embeds[0]).description) && F.flows.has(flowId) && w.added.length === 0);
  w = world(); ({ flowId } = await start(w)); await run(w, flowId, 'path', { values: ['discord'] }); await run(w, flowId, 'level', { values: ['1'] }); await run(w, flowId, 'continue');
  w.guild.members.fetch = async () => null; i = await run(w, flowId, 'confirm');
  ok('a member who left in the meantime is reported and nothing is issued', /no longer in this server/.test(j(i.calls.find(c => c[0] === 'edit')[1].embeds[0]).description));
  w = world(); const w3 = JSON.parse(JSON.stringify(await db.getConfig(w.id))); w3.paths.discord.levels = {}; db.configCache.set(w.id, w3);
  ({ flowId } = await start(w)); i = await run(w, flowId, 'path', { values: ['discord'] });
  ok('a path with no levels ends the flow and points to /config warnings', /config warnings/.test(j(last(i).embeds[0]).description) && !F.flows.has(flowId));

  console.log('every screen fits Discord\'s limits when converted');
  const big = { logChannelId: 'log', reasons: Array.from({ length: 25 }, (_, n) => ({ id: 'r' + n, text: 'Reason number ' + n + ' ' + 'x'.repeat(80) })), paths: {} };
  for (let p = 0; p < 5; p++) big.paths['p' + p] = { name: 'Path number ' + p + ' with a long name', emoji: '🎮', description: 'd'.repeat(100), levels: Object.fromEntries(Array.from({ length: 25 }, (_, n) => [n + 1, lv('r1', 'a very long duration text', 'Level name that is quite long ' + n)])), escalation: { thresholds: { 1: 3 } } };
  const wb = world(); db.configCache.set(wb.id, big); let sizes = [];
  for (const step of ['path', 'level', 'reason', 'confirm']) { const fl = { id: 'B' + step, modId: 'M1', guildId: wb.id, targetId: 'T1', targetTag: 'target#1', pathId: 'p1', step, level: 3, reason: 'x'.repeat(1000) }; const b = budget(await F.render(fl)); sizes.push(`${step}: ${b.comps}c/${b.chars}ch`); assert(b.comps <= 40 && b.chars <= 4000, `${step} too big ${JSON.stringify(b)}`); }
  ok('path, level (25), reason (25 premade) and confirm all fit: ' + sizes.join(', '), true);

  console.log('/warning give itself');
  w = world(); const rep = []; const mkCtx = (opts, member = w.target) => ({ interaction: { id: 'Q' + Math.random(), user: mod, channel: { id: 'chan' }, guild: w.guild, deferred: false, deferReply: async () => {}, options: { getUser: () => w.user, getString: n => opts[n] ?? null, getMember: () => member } }, guildId: w.id, E: null, reply: async p => rep.push(typeof p === 'string' ? { content: p } : p) });
  await runWarningGive(mkCtx({ level: '2', path: 'ingame', reason: 'Quick one' }));
  const q = [...db.activeWarnings.values()].filter(x => x.guildId === w.id);
  ok('with a level number it skips the guide and issues straight away on the chosen path', q.length === 1 && q[0].pathId === 'ingame' && q[0].level === 2 && q[0].reason === 'Quick one' && titleOf(rep.at(-1)) === 'Warning Issued');
  await runWarningGive(mkCtx({ level: 'verbal' })); const q2 = [...db.activeWarnings.values()].filter(x => x.guildId === w.id && x.level === 1);
  ok('a level name works too, and with no path it uses the first path', q2.at(-1).pathId === 'discord' && q2.at(-1).levelName === 'Verbal');
  await runWarningGive(mkCtx({ level: 'final', path: 'discord' })); ok('the start of a name is enough', [...db.activeWarnings.values()].some(x => x.guildId === w.id && x.level === 2 && x.pathId === 'discord'));
  await runWarningGive(mkCtx({ level: '1', path: 'nope' })); ok('an unknown path is refused', /Unknown path/.test(rep.at(-1).content));
  await runWarningGive(mkCtx({ level: '500' })); ok('a level that does not exist is refused', /not configured/.test(rep.at(-1).content));
  await runWarningGive(mkCtx({ level: 'banana' })); ok('an unknown level name is refused with a hint', /No level is called/.test(rep.at(-1).content) && /list that appears/.test(rep.at(-1).content));
  { const f = w.guild.members.fetch; w.guild.members.fetch = async () => null; await runWarningGive(mkCtx({ level: '1' }, null)); w.guild.members.fetch = f; }
  ok('a user who is not in the server is refused', /not in this server/.test(rep.at(-1).content));
  const before = F.flows.size; await runWarningGive(mkCtx({}));
  ok('without a level it starts the guided flow', F.flows.size === before + 1 && rep.at(-1).flags.includes(64) && /Warn Member/.test(titleOf(rep.at(-1))));
  const x = world(); x.guild.members.fetch = async () => x.target;
  const ctxFetch = mkCtx({ level: '1' }, null); ctxFetch.interaction.guild = x.guild; ctxFetch.guildId = x.id; ctxFetch.interaction.options.getUser = () => x.user;
  await runWarningGive(ctxFetch);
  ok('the member is fetched when it is not in the interaction (the cache is capped at 150 per server)', [...db.activeWarnings.values()].some(y => y.guildId === x.id));

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
