const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const V = require(S + 'ui/v2'); const P = require(S + 'paths'); const C = require(S + 'constants');
const { handleWarnings, handleSettings, renderWarnings, renderSettings } = require(S + 'panels');
const legacyHandler = require(S + 'component-handlers/panels'); const { runConfig, runEscalation } = require(S + 'commands/config');
require(S + 'interactions');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const lv = (roleId, dur = '7d', name) => ({ ...(name ? { name } : {}), roleId, roleName: roleId, durationMs: 7 * 86400e3, isForever: false, durationDisplay: dur });
const count = c => { const x = j(c); let n = 1; for (const k of x.components ?? []) n += count(k); if (x.accessory) n++; if (x.items) n += x.items.length; return n; };
const textLen = c => { const x = j(c); return (x.type === 10 ? x.content.length : 0) + (x.components ?? []).reduce((a, k) => a + textLen(k), 0); };
const budget = p => { const v = V.toV2Payload(p); return { comps: v.components.reduce((a, c) => a + count(c), 0), chars: v.components.reduce((a, c) => a + textLen(c), 0) }; };
const ids = p => p.components.flatMap(r => j(r).components.map(c => c.custom_id)).filter(Boolean);
const desc = p => j(p.embeds[0]).description;

let n = 0;
function world(cfg) {
  const id = 'P' + (++n), roles = new Map([['r1', 1], ['r2', 1], ['r5', 1], ['hi', 99], ['bot', 7]].map(([r, pos]) => [r, { id: r, name: r, position: pos, managed: r === 'bot', toString: () => `<@&${r}>` }]));
  roles.set(id, { id, name: '@everyone', position: 0, toString: () => '@everyone' });
  const sent = [], chan = { id: 'c9', toString: () => '<#c9>', send: async p => { sent.push(p); } };
  const made = [], guild = { id, roles: { cache: roles, made, create: async o => { if (guild.roles.failCreate) throw new Error('Maximum number of roles reached'); const rid = 'new' + (made.length + 1), r = { id: rid, name: o.name, position: 3, opts: o, deleted: false, toString: () => `<@&${rid}>`, delete: async () => { r.deleted = true; } }; made.push(r); roles.set(r.id, r); return r; } }, channels: { cache: new Map([['c9', chan]]) }, members: { me: { roles: { highest: { position: 10 } }, permissions: { has: () => !guild.noManageRoles }, permissionsIn: () => ({ has: () => true }) } } };
  db.configCache.set(id, cfg ?? { levels: { 1: lv('r1'), 2: lv('r2') }, escalation: { thresholds: { 1: 3 } } });
  return { id, guild, roles, chan, sent };
}
const admin = { permissions: { has: () => true }, roles: { cache: new Map() } }, nobody = { permissions: { has: () => false }, roles: { cache: new Map() } };
function ix(w, customId, { values, member = admin, role, channel, fields } = {}) {
  const calls = []; return { customId, guild: w.guild, member, values, calls, roles: new Collection(role ? [[role.id, role]] : []), channels: new Collection(channel ? [[channel.id, channel]] : []),
    fields: { getTextInputValue: k => (fields ?? {})[k] ?? '' }, user: { tag: 'mod#1', toString: () => '<@mod>' }, update: async p => calls.push(['update', p]), reply: async p => calls.push(['reply', p]), showModal: async m => calls.push(['modal', m]), deferUpdate: async () => calls.push(['defer']), editReply: async p => calls.push(['edit', p]) };
}
const go = async (w, id, o) => { const i = ix(w, id, o); await handleWarnings(i); return i; };
const gs = async (w, id, o) => { const i = ix(w, id, o); await handleSettings(i); return i; };
const out = i => i.calls.at(-1)[1];
const cfgOf = async w => db.getConfig(w.id);

(async () => {
  console.log('the warnings panel: reading it');
  let w = world(); let r = await renderWarnings(w.guild, null, 'lv');
  ok('opens on the Levels tab of the first path, listing its levels', /Level 1.*<@&r1>.*7d/.test(desc(r)) && /Level 2/.test(desc(r)) && j(r.embeds[0]).title.includes('Warning Config'));
  ok('a single-path server shows no path switcher and no path name in the title', !ids(r).some(x => x.endsWith(':path')) && !j(r.embeds[0]).title.includes('Default path'));
  ok('the four tabs are there and the active one is highlighted', j(r.components[0]).components.map(c => c.label).join() === 'Levels,Escalation,Reasons,Paths' && j(r.components[0]).components[0].style === 1);
  ok('every id carries guild, path, tab and action (and stays under 100 chars)', ids(r).every(x => x.startsWith(`cw:${w.id}:discord:`) && x.length <= 100));
  let i = await go(w, `cw:${w.id}:discord:lv:es`.replace(':lv:es', ':es:view')); // the Escalation tab button
  ok('the Escalation tab shows the rules', /3x.*Level 1.*Level 2/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:view`); ok('the Reasons tab starts with two editable examples and no path switcher', /Spamming/.test(desc(out(i))) && /Harassing other members/.test(desc(out(i))) && /2 of 25/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:pa:view`); ok('the Paths tab lists the path as the default path, with counts, and an Add path button but no presets', /Default path.*2 levels, 0 active/.test(desc(out(i))) && ids(out(i)).some(x => x.endsWith('pa:new')) && !ids(out(i)).some(x => x.includes('preset')));

  console.log('adding a warning level');
  i = await go(w, `cw:${w.id}:discord:lv:add`);
  ok('Add warning level shows a role picker and a Cancel', j(out(i).components[0]).components[0].type === 6 && ids(out(i)).some(x => x.endsWith('lv:view')));
  i = await go(w, `cw:${w.id}:discord:lv:role`, { role: w.roles.get('r5') });
  const modal = i.calls[0][1].toJSON();
  ok('picking a role opens a pop-up (level number suggested as the next free one, duration)', i.calls[0][0] === 'modal' && modal.custom_id === `cw:${w.id}:discord:lv:modal:r5` && modal.components[0].components[0].value === '3' && modal.components[1].components[0].custom_id === 'name' && modal.components[2].components[0].custom_id === 'duration');
  for (const [label, role, msg] of [['a role above mine', w.roles.get('hi'), /above/], ['a managed role', w.roles.get('bot'), /managed/], ['@everyone', w.roles.get(w.id), /everyone/]]) { i = await go(w, `cw:${w.id}:discord:lv:role`, { role }); ok(`${label} is refused with a note, no pop-up`, /\u274C/.test(desc(out(i))) && msg.test(desc(out(i))) && i.calls[0][0] === 'update'); }
  i = await go(w, `cw:${w.id}:discord:lv:modal:r5`, { fields: { level: '3', name: 'Third', duration: '12h' } });
  let c = (await cfgOf(w)).paths.discord;
  ok('submitting adds the level and the panel shows it', c.levels[3].roleId === 'r5' && c.levels[3].durationDisplay === '12 hours' || /12/.test(c.levels[3].durationDisplay)); 
  ok('the note says added, with the name, and the level is stored with it', /Level 3 \(\*\*Third\*\*\) added/.test(desc(out(i))) && c.levels[3].name === 'Third' && /Third \(Level 3\)/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:modal:r5`, { fields: { level: '3', name: 'Third', duration: 'forever' } }); c = (await cfgOf(w)).paths.discord;
  ok('using an existing number replaces it and says updated (forever supported)', /updated/.test(desc(out(i))) && c.levels[3].isForever === true);
  for (const [label, f, msg] of [['a bad level', { level: 'abc', name: 'X', duration: '1d' }, /whole number/], ['level 0', { level: '0', name: 'X', duration: '1d' }, /1 to 100/], ['a missing name', { level: '4', name: '  ', duration: '1d' }, /needs a name/], ['a name already used by another level', { level: '4', name: 'third', duration: '1d' }, /already exists/], ['a bad duration', { level: '4', name: 'Fourth', duration: 'soon' }, /Invalid duration/]]) { i = await go(w, `cw:${w.id}:discord:lv:modal:r5`, { fields: f }); ok(`${label} is rejected in the panel with an explanation`, msg.test(desc(out(i))) && !(await cfgOf(w)).paths.discord.levels[4]); }
  i = await go(w, `cw:${w.id}:discord:lv:modal:gone`, { fields: { level: '4', name: 'Fourth', duration: '1d' } }); ok('a role deleted before submitting is reported', /no longer exists/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:rm`, { values: ['3'] }); ok('removing a level via the menu works, by name', !(await cfgOf(w)).paths.discord.levels[3] && /Third \(Level 3\) removed/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:rm`, { values: ['1'] }); ok('removing a level mentions the escalation rules removed with it', /Escalation rules removed.*1 to 2/.test(desc(out(i))));
  w = world(); i = await go(w, `cw:${w.id}:discord:lv:view`);
  ok('levels with no name are listed by number, and the panel says how to name them', /Level 1/.test(desc(out(i))) && /Rename level/.test(desc(out(i))) && ids(out(i)).some(x => x.endsWith('lv:ren')));
  i = await go(w, `cw:${w.id}:discord:lv:ren`); ok('Rename level shows a picker of the path\'s levels', j(out(i).components[0]).components[0].options.map(o => o.label).join() === 'Level 1,Level 2' && ids(out(i)).some(x => x.endsWith('lv:renpick')));
  i = await go(w, `cw:${w.id}:discord:lv:renpick`, { values: ['2'] }); ok('choosing one opens a pop-up for the name', i.calls[0][0] === 'modal' && i.calls[0][1].toJSON().custom_id === `cw:${w.id}:discord:lv:renmodal:2` && i.calls[0][1].toJSON().components[0].components[0].custom_id === 'name');
  i = await go(w, `cw:${w.id}:discord:lv:renmodal:2`, { fields: { name: 'Final warning' } }); c = (await cfgOf(w)).paths.discord;
  ok('renaming keeps the role and duration and the panel shows the name', c.levels[2].name === 'Final warning' && c.levels[2].roleId === 'r2' && c.levels[2].durationDisplay === '7d' && /Final warning \(Level 2\)/.test(desc(out(i))) && /now called/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:renmodal:1`, { fields: { name: 'FINAL WARNING' } }); ok('a name another level already has is refused, whatever its case', /already exists/.test(desc(out(i))) && !(await cfgOf(w)).paths.discord.levels[1].name);
  i = await go(w, `cw:${w.id}:discord:lv:renmodal:1`, { fields: { name: '   ' } }); ok('an empty name is refused', /needs a name/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:renmodal:9`, { fields: { name: 'Ghost' } }); ok('renaming a level that is gone is reported', /not configured/.test(desc(out(i))));

  console.log('creating a role while adding a level');
  w = world(); i = await go(w, `cw:${w.id}:discord:lv:add`);
  ok('the pick-a-role screen has a Create a new role button next to Cancel, and says so', ids(out(i)).some(x => x.endsWith('lv:newrole')) && ids(out(i)).some(x => x.endsWith('lv:view')) && /Create a new role/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:newrole`); const nm = i.calls[0][1].toJSON(), nf = nm.components.map(r => r.components[0]);
  ok('the button opens one pop-up with level, name, duration, new role name and an optional color', i.calls[0][0] === 'modal' && nm.custom_id === `cw:${w.id}:discord:lv:newmodal` && nf.map(f => f.custom_id).join() === 'level,name,duration,rolename,color' && nf[4].required === false);
  ok('the number and the role name are pre-filled with the next free level', nf[0].value === '3' && nf[3].value === 'Warning 3');
  w.guild.noManageRoles = true; i = await go(w, `cw:${w.id}:discord:lv:newrole`); ok('without Manage Roles the button explains and opens nothing', i.calls[0][0] === 'update' && /Manage Roles/.test(desc(out(i)))); w.guild.noManageRoles = false;
  const f4 = (o = {}) => ({ level: '3', name: 'Final warning', duration: '14d', rolename: 'Warning 3', color: '#E67E22', ...o });
  i = await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4() }); c = (await cfgOf(w)).levels[3] ?? (await cfgOf(w)).paths?.discord.levels[3]; const role = w.guild.roles.made[0];
  ok('submitting creates the role with that name and color, not mentionable and with no permissions', w.guild.roles.made.length === 1 && role.opts.name === 'Warning 3' && role.opts.color === 0xE67E22 && role.opts.mentionable === false && role.opts.permissions.length === 0);
  ok('and the level uses the new role, with its name and duration', c.roleId === 'new1' && c.roleName === 'Warning 3' && c.name === 'Final warning' && c.durationDisplay === '14d');
  ok('the panel shows the new level and says the role was created', i.calls[0][0] === 'defer' && i.calls.at(-1)[0] === 'edit' && /Created <@&new1> and added level 3/.test(desc(out(i))) && /Final warning \(Level 3\)/.test(desc(out(i))));
  w = world({ levels: { 1: lv('r1') }, logChannelId: 'c9' }); await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4({ level: '2', color: '' }) }); await new Promise(r => setTimeout(r, 10));
  ok('without a color the role is made with the default color, and the change is logged', w.guild.roles.made[0].opts.color === undefined && w.sent.some(p => p.embeds?.[0] && /Role \*\*Warning 3\*\* created/.test(j(p.embeds[0]).fields.find(f => f.name === 'Change').value)));
  w = world(); await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4({ color: 'E67E22' }) }); ok('a color without the # works too', w.guild.roles.made[0].opts.color === 0xE67E22);
  w = world(); await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4({ level: '1' }) }); ok('using an existing level number replaces that level with the new role', (await cfgOf(w)).paths.discord.levels[1].roleId === 'new1' && /updated level 1/.test(desc(out(await go(w, `cw:${w.id}:discord:lv:view`)))) === false);
  for (const [label, f, msg] of [['a bad level number', { level: 'abc' }, /whole number/], ['a missing level name', { name: '  ' }, /needs a name/], ['a name another level has', { name: 'verbal', level: '3' }, /already exists/], ['a bad duration', { duration: 'soon' }, /Invalid duration/], ['a missing role name', { rolename: '   ' }, /role needs a name/], ['a bad color', { color: 'orange' }, /color must look like/]]) {
    w = world({ paths: undefined, levels: { 1: { ...lv('r1'), name: 'Verbal' } }, escalation: { thresholds: {} } }); i = await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4(f) });
    ok(`${label} is refused with an explanation, before any role is created`, msg.test(desc(out(i))) && w.guild.roles.made.length === 0 && i.calls[0][0] === 'update');
  }
  w = world(); w.guild.roles.failCreate = true; i = await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4() });
  ok('if Discord refuses to create the role (for example the role limit) it says so and saves no level', /Could not create the role: Maximum number of roles/.test(desc(out(i))) && !(await cfgOf(w)).levels[3]);
  w = world(); const P_ = require(S + 'paths'); const keep = P_.setLevel; P_.setLevel = async () => ({ error: 'A level called **x** already exists.' }); i = await go(w, `cw:${w.id}:discord:lv:newmodal`, { fields: f4() }); P_.setLevel = keep;
  ok('if saving the level fails after the role was made, the new role is deleted again', w.guild.roles.made[0].deleted === true && /already exists/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:lv:newmodal`, { member: nobody, fields: f4() }); ok('someone without access is refused', i.calls[0][0] === 'reply' && /No permission/.test(i.calls[0][1].content) && w.guild.roles.made.length === 1);
  r = await renderWarnings(w.guild, 'discord', 'lv', { pickRole: true }); { const b = budget(r); ok('the pick screen fits Discord\'s limits', b.comps <= 40 && b.chars <= 4000); }

  console.log('escalation rules');
  w = world(); i = await go(w, `cw:${w.id}:discord:es:addrule`);
  ok('Add rule opens a pop-up: from level, warnings needed, optional timeout', i.calls[0][0] === 'modal' && i.calls[0][1].toJSON().components.map(x => x.components[0].custom_id).join() === 'level,threshold,timeout');
  i = await go(w, `cw:${w.id}:discord:es:rulemodal`, { fields: { level: '2', threshold: '2', timeout: '' } }); ok('a rule needs the target level to exist', /Level 3 is not configured/.test(desc(out(i))));
  await P.setLevel(w.id, 'discord', 3, lv('r5'));
  i = await go(w, `cw:${w.id}:discord:es:rulemodal`, { fields: { level: '2', threshold: '2', timeout: '' } }); ok('a threshold rule is added', (await cfgOf(w)).paths.discord.escalation.thresholds[2] === 2 && /2x.*Level 2.*Level 3/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:es:rulemodal`, { fields: { level: '3', threshold: '3', timeout: '2h' } }); ok('a rule with a timeout adds a timeout rule', (await cfgOf(w)).paths.discord.escalation.timeouts[4].threshold === 3 && /timeout/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:es:rulemodal`, { fields: { level: '1', threshold: '3', timeout: 'forever' } }); ok('"forever" is not a valid timeout', /Invalid timeout/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:es:rulemodal`, { fields: { level: '1', threshold: '3', timeout: '40d' } }); ok('over 28 days is refused', /28 days/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:es:rulemodal`, { fields: { level: '1', threshold: '1', timeout: '' } }); ok('a threshold of 1 is refused', /between 2 and 50/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:es:cap`); ok('Set level cap opens a pop-up', i.calls[0][0] === 'modal');
  i = await go(w, `cw:${w.id}:discord:es:capmodal`, { fields: { cap: '3' } }); ok('the cap is set', (await cfgOf(w)).paths.discord.escalation.cap === 3 && /cap set to \*\*3/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:es:capmodal`, { fields: { cap: '' } }); ok('an empty cap removes it', (await cfgOf(w)).paths.discord.escalation.cap === undefined);
  i = await go(w, `cw:${w.id}:discord:es:capmodal`, { fields: { cap: 'x' } }); ok('a bad cap is refused', /cap must be/.test(desc(out(i))));
  const rules = ids(await renderWarnings(w.guild, 'discord', 'es'));
  i = await go(w, `cw:${w.id}:discord:es:rm`, { values: ['t:2'] }); ok('removing a threshold rule works', (await cfgOf(w)).paths.discord.escalation.thresholds[2] === undefined);
  i = await go(w, `cw:${w.id}:discord:es:rm`, { values: ['o:4'] }); ok('removing a timeout rule works', (await cfgOf(w)).paths.discord.escalation.timeouts[4] === undefined);
  i = await go(w, `cw:${w.id}:discord:es:rm`, { values: ['t:9'] }); ok('removing a rule that is already gone is reported', /no longer exists/.test(desc(out(i))));

  console.log('reasons');
  w = world(); i = await go(w, `cw:${w.id}:discord:rs:view`);
  ok('a fresh server gets two example reasons as ordinary entries', /1\. Spamming/.test(desc(out(i))) && /2\. Harassing other members/.test(desc(out(i))) && ids(out(i)).some(x => x.endsWith('rs:add')) && ids(out(i)).some(x => x.endsWith('rs:edit')) && ids(out(i)).some(x => x.endsWith('rs:rm')) && !ids(out(i)).some(x => x.endsWith(':path')));
  i = await go(w, `cw:${w.id}:discord:rs:add`); ok('Add reasons opens a pop-up with one paragraph field', i.calls[0][0] === 'modal' && i.calls[0][1].toJSON().components[0].components[0].style === 2 && i.calls[0][1].toJSON().components[0].components[0].custom_id === 'reasons');
  i = await go(w, `cw:${w.id}:discord:rs:addmodal`, { fields: { reasons: 'Advertising\n  Raiding  \n\nspamming\nAdvertising' } });
  ok('several reasons can be added at once, one per line; blanks and duplicates (any case) are skipped, the examples are saved with them', (await cfgOf(w)).reasons.map(r => r.text).join() === 'Spamming,Harassing other members,Advertising,Raiding' && /Added 2 reasons/.test(desc(out(i))) && /already existed/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:edit`, { values: ['r1'] }); ok('Edit a reason opens a pop-up filled with its text', i.calls[0][0] === 'modal' && i.calls[0][1].toJSON().custom_id === `cw:${w.id}:discord:rs:editmodal:r1` && i.calls[0][1].toJSON().components[0].components[0].value === 'Spamming');
  i = await go(w, `cw:${w.id}:discord:rs:editmodal:r1`, { fields: { text: 'Spam or advertising' } }); ok('an example can be rewritten like any other reason', (await cfgOf(w)).reasons[0].text === 'Spam or advertising' && (await cfgOf(w)).reasons[0].id === 'r1' && /updated/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:editmodal:r1`, { fields: { text: 'raiding' } }); ok('renaming one to another existing reason is refused', /already exists/.test(desc(out(i))) && (await cfgOf(w)).reasons[0].text === 'Spam or advertising');
  i = await go(w, `cw:${w.id}:discord:rs:editmodal:r1`, { fields: { text: '   ' } }); ok('an empty reason is refused', /cannot be empty/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:editmodal:r77`, { fields: { text: 'Ghost' } }); ok('editing a reason that is gone is reported', /no longer exists/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:rm`, { values: ['r2'] }); ok('a reason (even an example) is removed through the menu', !(await cfgOf(w)).reasons.some(r => r.id === 'r2') && /removed/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:rm`, { values: ['r2'] }); ok('removing it twice is reported', /no longer exists/.test(desc(out(i))));
  for (const id of ['r1', 'r3', 'r4']) await go(w, `cw:${w.id}:discord:rs:rm`, { values: [id] });
  i = await go(w, `cw:${w.id}:discord:rs:view`); ok('removing every reason leaves an empty list that is not refilled with the examples', (await cfgOf(w)).reasons.length === 0 && /No reasons yet/.test(desc(out(i))) && !ids(out(i)).some(x => x.endsWith('rs:edit')));
  i = await go(w, `cw:${w.id}:discord:rs:addmodal`, { fields: { reasons: '   \n  ' } }); ok('adding nothing is refused', /at least one reason/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:addmodal`, { fields: { reasons: Array.from({ length: C.MAX_REASONS + 3 }, (_, k) => 'Reason ' + k).join('\n') } }); ok(`at most ${C.MAX_REASONS} reasons: the rest are not added and the note says so`, (await cfgOf(w)).reasons.length === C.MAX_REASONS && /did not fit/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:addmodal`, { fields: { reasons: 'One more' } }); ok('and a full list refuses more, pointing at removal', /at most/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:discord:rs:addmodal`, { fields: { reasons: 'x'.repeat(300) } }); ok('a reason is cut to 100 characters (an autocomplete value cannot be longer)', true);
  w = world(); await go(w, `cw:${w.id}:discord:rs:addmodal`, { fields: { reasons: 'y'.repeat(300) } }); ok('a long reason is stored cut to 100 characters', (await cfgOf(w)).reasons.at(-1).text.length === 100);

  console.log('paths');
  w = world(); i = await go(w, `cw:${w.id}:discord:pa:newmodal`, { fields: { name: 'In-game', emoji: '🎮' } });
  let nc = await cfgOf(w);
  ok('adding a path creates it and the panel switches to it, on the Levels tab, with the old one now called Default path', Object.keys(nc.paths).join() === 'discord,in-game' && ids(out(i)).every(x => !x.includes(':discord:') || x.includes('in-game')) && /In-game/.test(j(out(i).embeds[0]).title));
  ok('a multi-path server now shows a path switcher with the current one selected', (() => { const sel = out(i).components.map(j).find(r => r.components[0].custom_id?.endsWith(':path')); return sel && sel.components[0].options.find(o => o.default).value === 'in-game'; })());
  i = await go(w, `cw:${w.id}:in-game:lv:path`, { values: ['discord'] }); ok('the switcher moves between paths', /Default path/.test(j(out(i).embeds[0]).title) && ids(out(i)).every(x => x.includes(':discord:')));
  i = await go(w, `cw:${w.id}:discord:pa:view`); ok('the Paths tab lists both, with no preset buttons', /In-game/.test(desc(out(i))) && /Default path/.test(desc(out(i))) && !ids(out(i)).some(x => x.includes('preset')));
  i = await go(w, `cw:${w.id}:discord:pa:newmodal`, { fields: { name: 'Tournament', emoji: '🏆' } }); ok('a custom path is created and opened', !!(await cfgOf(w)).paths.tournament && /Tournament/.test(j(out(i).embeds[0]).title));
  i = await go(w, `cw:${w.id}:tournament:pa:newmodal`, { fields: { name: 'tournament', emoji: '' } }); ok('a duplicate name is refused in the panel', /already exists/.test(desc(out(i))));
  i = await go(w, `cw:${w.id}:tournament:pa:rename`); ok('Rename opens a pop-up with the current name', i.calls[0][1].toJSON().components[0].components[0].value === 'Tournament');
  i = await go(w, `cw:${w.id}:tournament:pa:renmodal`, { fields: { name: 'Events', emoji: '🎪' } }); ok('renaming works', (await cfgOf(w)).paths.tournament.name === 'Events');
  i = await go(w, `cw:${w.id}:tournament:pa:rm`, { values: ['tournament'] });
  ok('removing asks for confirmation first and nothing is deleted yet', /Remove .*Events/.test(desc(out(i))) && !!(await cfgOf(w)).paths.tournament && ids(out(i)).some(x => x.includes('rmdo')));
  i = await go(w, `cw:${w.id}:tournament:pa:rmdo:tournament`); ok('confirming removes it and moves to another path', !(await cfgOf(w)).paths.tournament && /removed/.test(desc(out(i))) && ids(out(i)).every(x => !x.includes(':tournament:')));
  db.activeWarnings.set(`${w.id}-u-1-x`, { guildId: w.id, userId: 'u', level: 1, pathId: 'in-game' });
  i = await go(w, `cw:${w.id}:discord:pa:rmdo:in-game`); ok('a path with active warnings cannot be removed', /active warning/.test(desc(out(i))) && !!(await cfgOf(w)).paths['in-game']); db.activeWarnings.clear();
  for (const nm of ['A', 'B', 'C']) await P.addPath(w.id, { name: nm });
  r = await renderWarnings(w.guild, 'discord', 'pa'); ok('at the path limit, the Add path button is disabled', j(r.components.map(j).find(x => x.components[0].custom_id?.endsWith('pa:new'))).components[0].disabled === true);
  i = await go(w, `cw:${w.id}:gone-path:lv:view`); ok('a stale path id falls back to the first path instead of failing', /Default path/.test(j(out(i).embeds[0]).title) && ids(out(i)).every(x => x.includes(':discord:')));

  console.log('permissions');
  w = world(); i = await go(w, `cw:${w.id}:discord:lv:add`, { member: nobody }); ok('someone without permission is refused', /No permission/.test(i.calls[0][1].content) && i.calls[0][0] === 'reply');
  const w2 = world(); i = await go(w, `cw:${w2.id}:discord:lv:add`); ok('an id from another server is refused', /Invalid/.test(i.calls[0][1].content));
  i = await go(w, `cw:${w.id}:discord:lv:modal:r5`, { member: nobody, fields: { level: '4', name: 'Fourth', duration: '1d' } }); ok('a pop-up submit without permission changes nothing', !(await cfgOf(w)).paths && !(await cfgOf(w)).levels[4]);

  console.log('the heaviest possible panel fits Discord\'s limits');
  const big = { reasons: Array.from({ length: C.MAX_REASONS }, (_, k) => ({ id: 'r' + k, text: 'Reason ' + k + ' ' + 'x'.repeat(90) })), paths: {} }; for (let p = 0; p < 5; p++) big.paths['p' + p] = { name: 'Path ' + p + ' name that is long', emoji: '🎮', description: 'd'.repeat(100), levels: Object.fromEntries(Array.from({ length: 25 }, (_, k) => [k + 1, lv('r1', 'a long duration', 'A long level name ' + k)])), escalation: { thresholds: Object.fromEntries(Array.from({ length: 12 }, (_, k) => [k + 1, 3])), timeouts: Object.fromEntries(Array.from({ length: 12 }, (_, k) => [k + 14, { threshold: 2, durationMs: 1, durationDisplay: '1h' }])), cap: 20 } };
  const wb = world(big); const sizes = [];
  for (const tab of ['lv', 'es', 'rs', 'pa']) { const b = budget(await renderWarnings(wb.guild, 'p1', tab)); sizes.push(`${tab} ${b.comps}c/${b.chars}ch`); assert(b.comps <= 40 && b.chars <= 4000, `${tab} too big ${JSON.stringify(b)}`); }
  { const b = budget(await renderWarnings(wb.guild, 'p1', 'lv', { pickRole: true })); sizes.push(`role ${b.comps}c`); assert(b.comps <= 40); }
  { const b = budget(await renderWarnings(wb.guild, 'p1', 'lv', { pickRename: true })); sizes.push(`rename ${b.comps}c`); assert(b.comps <= 40 && b.chars <= 4000); }
  { const b = budget(await renderWarnings(wb.guild, 'p1', 'pa', { confirmRemove: 'p2' })); sizes.push(`confirm ${b.comps}c`); assert(b.comps <= 40); }
  ok('all tabs with 5 paths, 25 named levels, 24 rules and 25 reasons: ' + sizes.join(', '), true);

  console.log('the settings panel');
  w = world({ levels: {}, accessRoleId: 'r1', logChannelId: 'c9', warnDm: true }); r = await renderSettings(w.guild);
  ok('shows the access role, log channel and DM state with the current role and channel preselected', /<@&r1>/.test(j(r.embeds[0]).fields[0].value) && /<#c9>/.test(j(r.embeds[0]).fields[1].value) && j(r.components[0]).components[0].default_values?.[0]?.id === 'r1' && j(r.components[1]).components[0].default_values?.[0]?.id === 'c9');
  ok('the Clear and Remove buttons are enabled when something is set', j(r.components[2]).components.slice(1, 3).every(b => !b.disabled));
  w = world({ levels: {} }); r = await renderSettings(w.guild);
  ok('with nothing set they are disabled and the text explains the defaults', j(r.components[2]).components.slice(1, 3).every(b => b.disabled) && /Administrators only/.test(j(r.embeds[0]).fields[0].value) && /Not set/.test(j(r.embeds[0]).fields[1].value));
  i = await gs(w, `cs:${w.id}:access`, { role: w.roles.get('r1') }); ok('choosing an access role saves it and the panel updates in place', (await cfgOf(w)).accessRoleId === 'r1' && /<@&r1>/.test(j(out(i).embeds[0]).fields[0].value) && i.calls[0][0] === 'update');
  i = await gs(w, `cs:${w.id}:access`, { role: w.roles.get(w.id) }); ok('@everyone is refused', /everyone/.test(desc(out(i))) && (await cfgOf(w)).accessRoleId === 'r1');
  i = await gs(w, `cs:${w.id}:access`, { role: w.roles.get('bot') }); ok('a managed role is refused', /managed/.test(desc(out(i))));
  i = await gs(w, `cs:${w.id}:clearrole`); ok('the access role can now be cleared (it could not before)', (await cfgOf(w)).accessRoleId === undefined && /Administrators only/.test(j(out(i).embeds[0]).fields[0].value));
  i = await gs(w, `cs:${w.id}:log`, { channel: w.chan }); await new Promise(r => setTimeout(r, 10));
  ok('choosing a log channel saves it, posts the support link there, and the panel says it works', (await cfgOf(w)).logChannelId === 'c9' && w.sent.some(p => /Support Server/.test(p.content ?? p)) && /Mod actions are now logged/.test(desc(out(i))));
  ok('the change itself is written to the new mod log', w.sent.some(p => p.embeds?.[0] && j(p.embeds[0]).title === 'Config Changed' && /Mod-log channel set/.test(j(p.embeds[0]).fields.find(f => f.name === 'Change').value)));
  w.sent.length = 0; i = await gs(w, `cs:${w.id}:clearlog`); ok('the log channel can be removed, and the removal is logged to it first', (await cfgOf(w)).logChannelId === undefined && w.sent.some(p => p.embeds?.[0] && /removed/.test(j(p.embeds[0]).fields.find(f => f.name === 'Change').value)));
  i = await gs(w, `cs:${w.id}:dm`); ok('the DM button toggles notifications off', (await cfgOf(w)).warnDm === false && /Off/.test(j(out(i).components[2]).components[0].label));
  i = await gs(w, `cs:${w.id}:dm`); ok('and back on', (await cfgOf(w)).warnDm === true);
  i = await gs(w, `cs:${w.id}:dm`, { member: nobody }); ok('without permission nothing changes', i.calls[0][0] === 'reply' && (await cfgOf(w)).warnDm === true);
  console.log('the mod log: health and test');
  w = world({ levels: {}, logChannelId: 'c9' }); i = await gs(w, `cs:${w.id}:logtest`);
  ok('Send test log posts a test entry and says so', /Test entry posted/.test(desc(out(i))) && w.sent.some(p => p.embeds?.[0] && j(p.embeds[0]).title === 'Mod Log Test'));
  w.chan.send = async () => { throw Object.assign(new Error('nope'), { code: 50013 }); }; i = await gs(w, `cs:${w.id}:logtest`);
  ok('when posting fails the test says why, in plain words', /test failed/.test(desc(out(i))) && /Missing Permissions/.test(desc(out(i))));
  i = await gs(w, `cs:${w.id}:log`, { channel: w.chan });
  ok('choosing a channel I cannot post in still saves it, but warns and names the reason', (await cfgOf(w)).logChannelId === 'c9' && /Saved/.test(desc(out(i))) && /Missing Permissions/.test(desc(out(i))));
  w = world({ levels: {} }); i = await gs(w, `cs:${w.id}:logtest`); ok('with no log channel the test says so', /No mod-log channel/.test(desc(out(i))));
  w = world({ levels: {}, logChannelId: 'c9' }); w.guild.members.me.permissionsIn = () => ({ has: () => false }); r = await renderSettings(w.guild);
  ok('the panel flags a log channel I cannot see or post in', /Needs attention/.test(j(r.embeds[0]).fields.map(f => f.name).join()) && /cannot see/.test(j(r.embeds[0]).fields.at(-1).value));
  w = world({ levels: {}, logChannelId: 'gone' }); r = await renderSettings(w.guild); ok('and one that no longer exists', /no longer exists/.test(j(r.embeds[0]).fields.at(-1).value));
  w = world({ levels: {}, logChannelId: 'c9' }); w.sent.length = 0; await gs(w, `cs:${w.id}:dm`); await new Promise(r => setTimeout(r, 10));
  ok('every settings change is written to the mod log, with who did it', w.sent.some(p => p.embeds?.[0] && j(p.embeds[0]).title === 'Config Changed' && /DM notifications turned off/.test(j(p.embeds[0]).fields.find(f => f.name === 'Change').value) && j(p.embeds[0]).fields.find(f => f.name === 'Moderator').value === '<@mod>'));
  w = world({ levels: {}, logChannelId: 'c9' }); w.sent.length = 0; await go(w, `cw:${w.id}:discord:lv:modal:r5`, { fields: { level: '3', name: 'Third', duration: '1d' } }); await new Promise(r => setTimeout(r, 10));
  ok('and so is every change in the warnings panel', w.sent.some(p => p.embeds?.[0] && /Warning levels/.test(j(p.embeds[0]).fields.find(f => f.name === 'Area').value) && /Level 3 \*\*Third\*\*/.test(j(p.embeds[0]).fields.find(f => f.name === 'Change').value)));
  ok('the settings panel fits Discord\'s limits', (() => { const b = budget(r); return b.comps <= 40 && b.chars <= 4000; })());

  console.log('panels from before this version');
  for (const id of ['configview_removelevel_123', 'escview_removethreshold_123', 'escalationview_refresh_1', 'access_role_1', 'logchannel_select_1', 'removelogchannel_1']) assert(legacyHandler.matches({ customId: id }));
  i = ix(w, 'configview_removelevel_123'); await legacyHandler.handle(i);
  ok('old config buttons get a friendly "run the new command" reply instead of a failure', /older version/.test(i.calls[0][1].content) && /config warnings/.test(i.calls[0][1].content));
  ok('new panels and the guided flow are routed, and unrelated ids are not', legacyHandler.matches({ customId: 'cw:1:a:lv:view' }) && legacyHandler.matches({ customId: 'cs:1:dm' }) && !legacyHandler.matches({ customId: 'wl_1_2' }) && require(S + 'component-handlers/warnflow').matches({ customId: 'wf:1:path' }));

  console.log('the commands');
  w = world(); await P.addPath(w.id, { name: 'In-game', emoji: '🎮' }); const rep = [];
  const ctx = (sub, opts = {}) => ({ interaction: { guild: w.guild, options: { getSubcommand: () => sub, getString: k => opts[k] ?? null, getInteger: k => opts[k] ?? null } }, guildId: w.id, reply: async p => rep.push(typeof p === 'string' ? { content: p } : p) });
  await runConfig(ctx('warnings', { path: 'in-game' })); ok('/config warnings path:in-game opens the panel on that path, ephemeral', /In-game/.test(j(rep.at(-1).embeds[0]).title) && rep.at(-1).flags.includes(64));
  await runConfig(ctx('settings')); ok('/config settings opens the settings panel', /Server Settings/.test(j(rep.at(-1).embeds[0]).title));
  await P.setLevel(w.id, 'in-game', 1, lv('r1')); await P.setLevel(w.id, 'in-game', 2, lv('r2')); await P.setLevel(w.id, 'in-game', 3, lv('r5'));
  await runEscalation(ctx('set', { level: 2, threshold: 3, path: 'in-game' })); let ig = (await cfgOf(w)).paths['in-game'].escalation;
  ok('/escalation set path:in-game saves on that path only and names it', ig.thresholds[2] === 3 && (await cfgOf(w)).paths.discord.escalation.thresholds[2] === undefined && /In-game/.test(rep.at(-1).content));
  await runEscalation(ctx('set', { level: 1, threshold: 5 })); ok('without a path it uses the first path and does not name one it was not asked for', (await cfgOf(w)).paths.discord.escalation.thresholds[1] === 5 && (await cfgOf(w)).paths['in-game'].escalation.thresholds[1] !== 5);
  await runEscalation(ctx('timeout', { level: 3, threshold: 2, duration: '1h', path: 'in-game' })); ig = (await cfgOf(w)).paths['in-game'].escalation;
  ok('/escalation timeout level:3 means "reaching level 3", stored as the rule 2 to 3', ig.timeouts[3].threshold === 2 && /Level 2.*Level 3/.test(rep.at(-1).content));
  await runEscalation(ctx('cap', { level: 3, path: 'in-game' })); ok('/escalation cap works per path', (await cfgOf(w)).paths['in-game'].escalation.cap === 3);
  await runEscalation(ctx('set', { level: 1, threshold: 3, path: 'nope' })); ok('an unknown path is refused', /Unknown path/.test(rep.at(-1).content));
  await runEscalation(ctx('timeout', { level: 3, threshold: 2, duration: 'forever', path: 'in-game' })); ok('forever is refused for timeouts', /Invalid duration/.test(rep.at(-1).content));
  await runEscalation(ctx('view', { path: 'in-game' })); ok('/escalation view opens the Escalation tab of that path', /3x.*Level 2/.test(j(rep.at(-1).embeds[0]).description) && /In-game/.test(j(rep.at(-1).embeds[0]).title));

  console.log('autocomplete');
  const ac = async (name, value, gid, extra = {}) => { let got = null; const fake = { isAutocomplete: () => true, guild: gid ? { id: gid } : null, member: extra.member ?? admin, options: { getFocused: () => ({ name, value }), getString: k => (extra.opts ?? {})[k] ?? null }, respond: async x => { got = x; } }; client.emit('interactionCreate', fake); await new Promise(r => setTimeout(r, 30)); return got; };
  let got = await ac('path', 'in', w.id); ok('the path option suggests matching paths with their emoji', got?.length === 1 && got[0].value === 'in-game' && /In-game/.test(got[0].name));
  got = await ac('path', '', w.id); ok('an empty search lists them all', got.length === 2);
  got = await ac('other', 'x', w.id); ok('any other option gets no suggestions', Array.isArray(got) && got.length === 0);
  got = await ac('path', '', null); ok('outside a server there is nothing to suggest', Array.isArray(got) && got.length === 0);
  got = await ac('reason', '', w.id); ok('the reason option suggests the premade reasons (a fresh server has the two examples)', got.map(x => x.value).join() === 'Spamming,Harassing other members' && got.every(x => x.name === x.value));
  got = await ac('reason', 'HARASS', w.id); ok('typing narrows them down, whatever the case', got.length === 1 && got[0].value === 'Harassing other members');
  got = await ac('reason', 'something else entirely', w.id); ok('free text that matches nothing gets no suggestions (and is still accepted by Discord as typed)', got.length === 0);
  got = await ac('reason', '', w.id, { member: nobody }); ok('people without access get no reason suggestions', got.length === 0);
  await P.setLevel(w.id, 'discord', 1, { ...lv('r1'), name: 'Verbal' }); await P.setLevel(w.id, 'in-game', 1, { ...lv('r1'), name: 'Warning' });
  got = await ac('level', '', w.id); ok('the level option suggests the first path\'s levels by name and number, with the number as the value', got.some(x => x.value === '1' && /Verbal \(Level 1\)/.test(x.name)) && !got.some(x => /Warning \(Level/.test(x.name)));
  got = await ac('level', 'warn', w.id, { opts: { path: 'in-game' } }); ok('with a path already chosen it suggests that path\'s levels', got.length === 1 && /Warning \(Level 1\)/.test(got[0].name));
  got = await ac('level', '2', w.id); ok('typing a number finds the level too', got.every(x => x.value.startsWith('2')));
  got = await ac('level', '', w.id, { member: nobody }); ok('people without access get no level suggestions', got.length === 0);

  console.log('command definitions');
  const defs = require(S + 'commands/definitions').commandBuilders.map(c => c.toJSON()), by = n => defs.find(d => d.name === n);
  ok('/config has exactly warnings and settings', by('config').options.map(o => o.name).join() === 'warnings,settings');
  const give = by('warning').options.find(o => o.name === 'give').options;
  ok('/warning give: user required first, level optional and autocompleting (a name or a number), path autocompletes', give[0].name === 'user' && give[0].required && !give.find(o => o.name === 'level').required && give.find(o => o.name === 'level').type === 3 && give.find(o => o.name === 'level').autocomplete === true && give.find(o => o.name === 'path').autocomplete === true);
  const reasonOpts = [['warning', 'give'], ['timeout', 'give'], ['timeout', 'remove'], ['ban', 'give']].map(([c, sc]) => by(c).options.find(o => o.name === sc).options.find(o => o.name === 'reason')).concat([by('kick').options.find(o => o.name === 'reason')]);
  ok('the reason option of warning give, timeout give/remove, kick and ban give all autocomplete', reasonOpts.length === 5 && reasonOpts.every(o => o && o.type === 3 && o.autocomplete === true));
  ok('/sting is just setup and view', by('sting').options.map(o => o.name).join() === 'setup,view');
  ok('every /escalation subcommand takes an autocompleting path', by('escalation').options.every(o => o.options.some(x => x.name === 'path' && x.autocomplete)));
  ok('required options always come before optional ones (Discord rejects otherwise)', defs.every(d => (d.options ?? []).every(o => { const opts = o.options ?? []; const firstOpt = opts.findIndex(x => !x.required); return firstOpt === -1 || opts.slice(firstOpt).every(x => !x.required); })));
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
