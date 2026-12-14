// The welcome message, the setup guide and Quick-Start.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection, PermissionFlagsBits: P, ChannelType: CT, MessageFlags } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot', displayAvatarURL: () => 'https://cdn.example/avatar.png' };
const Wz = require(S + 'welcome'); const { runSetup } = require(S + 'commands/setup'); const handler = require(S + 'component-handlers/welcome');
const { WEBSITE_URL, SUPPORT_SERVER_URL } = require(S + 'constants'); const { getStingConfig } = require(S + 'honeypot/config'); const Paths = require(S + 'paths');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const ALL = new Set([P.ManageChannels, P.ManageRoles, P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory, P.ManageGuild]);
const admin = { permissions: { has: () => true }, roles: { cache: new Map() } }, nobody = { permissions: { has: () => false }, roles: { cache: new Map() } };
const adder = { id: 'adder', tag: 'adder#1', toString: () => '<@adder>', dms: [], send: async function (p) { if (this.blocked) throw new Error('closed'); this.dms.push(p); } };
let n = 0;
function world({ perms = ALL, access = null, system = true, channels = ['general'] } = {}) {
  const gid = 'W' + (++n), logs = [], pm = f => (Array.isArray(f) ? f.every(x => perms.has(x)) : perms.has(f));
  const guild = { id: gid, name: 'The Corner', roles: { everyone: { id: gid }, cache: new Map(access ? [[access, { id: access }]] : []), createdRoles: [], create: async o => { const id = 'role' + (guild.roles.createdRoles.length + 1), r = { id, name: o.name, toString: () => `<@&${id}>` }; guild.roles.createdRoles.push(o); guild.roles.cache.set(id, r); return r; } },
    members: { me: { id: 'bot', permissions: { has: pm }, permissionsIn: () => ({ has: pm }) }, fetch: async id => (id === 'adder' ? { id: 'adder' } : null) }, createdChannels: [], systemChannel: null, owner: { id: 'owner', tag: 'owner#1', dms: [], send: async function (p) { this.dms.push(p); } }, fetchOwner: async () => ({ user: guild.owner }),
    channels: { cache: new Map(), create: async o => { const c = mkCh('new' + (guild.createdChannels.length + 1), o.type, o.name); guild.createdChannels.push(o); return c; } } };
  const mkCh = (id, type = CT.GuildText, name = id, { writable = true, pos = 0, fail = false, hidden = false, viewers = [], adderCanSee = true } = {}) => { const c = { id, name, type, rawPosition: pos, sent: [], toString: () => `<#${id}>`, permissionsFor: t => ({ has: f => { const who = t?.id; if (who === 'bot') return writable; if (who === gid) return !hidden; if (who === 'adder') return adderCanSee; return viewers.includes(who); } }), send: async p => { if (fail) throw new Error('nope'); c.sent.push(p); return { id: 'm' }; } }; guild.channels.cache.set(id, c); return c; };
  const log = { id: 'log', type: CT.GuildText, send: async p => { logs.push(p.embeds ? j(p.embeds[0]) : { content: p.content }); return { id: 'l' }; } }; guild.channels.cache.set('log', log);
  channels.forEach((name, k) => mkCh(name, CT.GuildText, name, { pos: k + 1 }));
  if (system) guild.systemChannel = guild.channels.cache.get('general') ?? mkCh('sys');
  db.configCache.set(gid, { logChannelId: 'log', ...(access ? { accessRoleId: access } : {}) });
  return { gid, guild, mkCh, logs };
}
const click = async (w, action, { goals = null, i = 0, values, roles = [], channels = [], member = admin, user = adder, ephemeral = false, guild = w.guild } = {}) => {
  const calls = []; const it = { customId: goals === null ? `wz:${w.gid}:${action}` : `wz:${w.gid}:${action}:${goals}:${i}`, guild, user, member, values, roles: new Collection(roles.map(r => [r.id, r])), channels: new Collection(channels.map(c => [c.id, c])),
    message: { flags: { has: f => ephemeral && f === MessageFlags.Ephemeral } }, deferred: false, update: async p => calls.push(['update', p]), reply: async p => calls.push(['reply', p]), deferUpdate: async () => { it.deferred = true; }, editReply: async p => calls.push(['edit', p]) };
  await Wz.handleWelcome(it); await new Promise(r => setTimeout(r, 5)); return { calls, last: calls.at(-1) };
};
// The screens are native Components V2 (a container of text plus action rows), so text is read from the text parts.
const parts = p => (p.components ?? []).map(j);
const textsOf = p => { const out = []; const walk = x => { if (x.type === 10) out.push(x.content); (x.components ?? []).forEach(walk); if (x.accessory) walk(x.accessory); }; parts(p).forEach(walk); return out; };
const full = p => textsOf(p).join('\n'), title = p => (full(p).match(/^## (.*)$/m) ?? [])[1], desc = full;
const rowsOf = p => parts(p).filter(x => x.type === 1), ids = p => rowsOf(p).flatMap(r => r.components).map(c => c.custom_id).filter(Boolean);
(async () => {
  console.log('the welcome message');
  let w = world(); let m = Wz.renderWelcome(w.guild, { user: adder });
  ok('it greets the server by name and says who added me', /reporting for duty/.test(title(m)) && /The Corner/.test(desc(m)) && /Added by <@adder>/.test(desc(m)) && /Tip: you can re-run this setup anytime with/.test(desc(m)) && /\/setup/.test(desc(m)));
  ok('it is built natively (no embeds), as one container followed by the controls', !m.embeds && parts(m)[0].type === 17 && parts(m).slice(1).every(x => x.type === 1));
  ok('it uses the bot\'s own avatar as the thumbnail (no external image that can fail to load)', JSON.stringify(parts(m)).includes('https://cdn.example/avatar.png') && parts(m)[0].components[0].accessory.type === 11);
  ok('it says protection is already on', /already switched on/.test(desc(m)));
  const [r1, r2] = rowsOf(m);
  ok('a goal menu with the six goals, pick one or more, plus four buttons', r1.components[0].type === 3 && r1.components[0].options.map(o => o.value).join('') === 'alwrsp' && r1.components[0].min_values === 1 && r1.components[0].max_values === 6 && /What do you want to set up/.test(r1.components[0].placeholder) && r2.components.length === 4);
  ok('buttons: Quick-Start (green), Commands, and link buttons to the website and the support server', r2.components[0].label === 'Quick-Start' && r2.components[0].style === 3 && r2.components[1].label === 'Commands' && r2.components[2].url === WEBSITE_URL && r2.components[3].url === SUPPORT_SERVER_URL && r2.components[2].style === 5);
  ok('every id is wz:<guild>:... and fits Discord\'s limit', ids(m).every(x => x.startsWith(`wz:${w.gid}:`) && x.length <= 100) && handler.matches({ customId: ids(m)[0] }) && !handler.matches({ customId: 'ch:1:go' }));
  ok('re-running it says who opened /setup instead', /Setup opened by <@adder>/.test(desc(Wz.renderWelcome(w.guild, { user: adder, rerun: true }))));
  const dm = Wz.renderWelcome(w.guild, { user: adder, dm: true }); ok('the DM version has no buttons and points at /setup', rowsOf(dm).length === 0 && /Run \/setup in your server/.test(desc(dm)) && !/`\/setup`/.test(desc(dm)));

  console.log('where it is posted');
  const staffRole = { id: 'admins', permissions: { has: f => f === P.Administrator } }, memberRole = { id: 'members', permissions: { has: () => false } };
  w = world({ system: false, channels: ['general'] }); let where = await Wz.sendWelcome(w.guild, adder);
  ok('with only public channels, the one named like general is used (the system channel no longer matters)', where.id === 'general' && w.guild.channels.cache.get('general').sent.length === 1);
  w = world({ system: false, channels: ['general'] }); w.guild.roles.cache.set('admins', staffRole); w.mkCh('chat-room', CT.GuildText, 'chat-room', { hidden: true, viewers: ['admins'] }); w.mkCh('team-staff', CT.GuildText, 'team-staff', { hidden: true, viewers: ['admins'] });
  where = await Wz.sendWelcome(w.guild, adder);
  ok('a private channel seen only by staff roles beats a public one, and a staff-like name wins within them', where.id === 'team-staff' && w.guild.channels.cache.get('general').sent.length === 0);
  ok('the welcome carries the goal menu and buttons there, and pings nobody', rowsOf(where.sent[0]).length === 2 && JSON.stringify(where.sent[0].allowedMentions) === JSON.stringify({ parse: [] }));
  w = world({ system: false, channels: ['general'] }); w.guild.roles.cache.set('admins', staffRole); w.guild.roles.cache.set('members', memberRole); w.mkCh('secret', CT.GuildText, 'secret', { hidden: true, viewers: ['members'] }); w.mkCh('vault', CT.GuildText, 'vault', { hidden: true, viewers: ['admins'] });
  where = await Wz.sendWelcome(w.guild, adder); ok('a channel that ordinary roles can read is not "staff only", so the staff-only one is chosen even without a name hint', where.id === 'vault');
  w = world({ system: false, channels: ['general'] }); w.guild.roles.cache.set('members', memberRole); w.mkCh('secret', CT.GuildText, 'secret', { hidden: true, viewers: ['members'] }); where = await Wz.sendWelcome(w.guild, adder);
  ok('with no staff-only channel, any channel hidden from @everyone is used', where.id === 'secret');
  w = world({ system: false, channels: ['general'] }); w.guild.roles.cache.set('admins', staffRole); w.mkCh('staff-room', CT.GuildText, 'staff-room', { hidden: true, viewers: ['admins'], adderCanSee: false }); where = await Wz.sendWelcome(w.guild, adder);
  ok('a staff channel the person who added me cannot read is skipped', where.id === 'general');
  w = world({ system: false, channels: [] }); w.guild.roles.cache.set('admins', staffRole); w.mkCh('staff-room', CT.GuildText, 'staff-room', { hidden: true, viewers: ['admins'], adderCanSee: false }); adder.dms.length = 0; where = await Wz.sendWelcome(w.guild, adder);
  ok('and if that leaves no channel at all, they get it by DM, without buttons', where === adder && adder.dms.length === 1 && rowsOf(adder.dms[0]).length === 0);
  w = world({ system: false, channels: ['chat', 'rules'] }); w.guild.channels.cache.get('chat').permissionsFor = () => ({ has: () => false }); where = await Wz.sendWelcome(w.guild, adder);
  ok('a channel I cannot write in is ignored; the first one I can is used', where.id === 'rules');
  w = world({ system: false, channels: [] }); w.mkCh('staff-room', CT.GuildText, 'staff-room', { fail: true }); adder.dms.length = 0; where = await Wz.sendWelcome(w.guild, adder);
  ok('if posting in the chosen channel fails, it falls through to a DM to the adder', where === adder && adder.dms.length === 1);
  w = world({ system: false, channels: [] }); adder.dms.length = 0; where = await Wz.sendWelcome(w.guild, null);
  ok('with nobody recorded as the adder and no channel, the owner gets the DM', where === w.guild.owner && w.guild.owner.dms.length === 1 && !adder.dms.length);
  w = world({ system: false, channels: [] }); adder.blocked = true; where = await Wz.sendWelcome(w.guild, adder); adder.blocked = false;
  ok('if their DMs are closed it DMs the owner', where === w.guild.owner && w.guild.owner.dms.length === 1);
  w = world({ system: false, channels: [] }); w.guild.owner.send = async () => { throw new Error('closed'); }; ok('and if nothing works it quietly returns null', (await Wz.sendWelcome(w.guild, null)) === null);
  w = world({ system: false, channels: ['general'] }); w.guild.members.fetch = async () => null; where = await Wz.sendWelcome(w.guild, adder); ok('if the adder cannot be looked up (they left) the visibility rule is simply not applied', where.id === 'general');

  console.log('permissions');
  w = world(); let c = await click(w, 'goals', { values: ['a'], member: nobody });
  ok('someone without access is refused, privately', c.last[0] === 'reply' && /Only administrators/.test(c.last[1].content) && c.last[1].flags.includes(64));
  c = await click(w, 'goals', { values: ['a'], guild: null }); ok('a click outside a server says to run /setup there', /\/setup/.test(c.last[1].content));
  c = await click(w, 'goals', { values: [] }); ok('picking nothing is refused', /at least one goal/.test(c.last[1].content));

  console.log('the goal menu and the wizard');
  c = await click(w, 'goals', { values: ['s', 'a', 'l'] });
  ok('picking goals on the public message answers privately, in the fixed order, starting at step 1', c.last[0] === 'reply' && c.last[1].flags.includes(64) && /Step 1 of 3: Moderator access role/.test(title(c.last[1])));
  ok('the wizard ids carry the chosen goals in order and fit the limit', ids(c.last[1]).some(x => x.includes(':next:als:0')) && ids(c.last[1]).every(x => x.length <= 100));
  c = await click(w, 'next', { goals: 'als', i: 0, ephemeral: true }); ok('Next inside the guide updates the same message to the next goal', c.last[0] === 'update' && /Step 2 of 3: Mod-log channel/.test(title(c.last[1])));
  c = await click(w, 'next', { goals: 'als', i: 2, ephemeral: true }); ok('the last Next ends on a finished screen', /Setup finished/.test(title(c.last[1])) && /\/setup/.test(desc(c.last[1])));
  c = await click(w, 'home', { ephemeral: true }); ok('Back to start shows the welcome again', /reporting for duty/.test(title(c.last[1])) && /Setup opened by/.test(desc(c.last[1])));
  c = await click(w, 'help', {}); ok('Commands shows the help overview privately', c.last[0] === 'reply' && /Police|Help|Commands/i.test(title(c.last[1])));
  const last = await click(w, 'next', { goals: 'a', i: 0, ephemeral: true }); ok('the Finish button of a one-goal guide ends it', /Setup finished/.test(title(last.last[1])));
  c = await click(w, 'goals', { values: ['a'] }); ok('the last step is labelled Finish', rowsOf(c.last[1]).at(-1).components[0].label === 'Finish');

  console.log('goal: access role');
  w = world(); c = await click(w, 'role', { goals: 'a', i: 0, roles: [{ id: 'mods', name: 'Mods', toString: () => '<@&mods>' }], ephemeral: true });
  ok('picking a role sets it, says so and stays on the step', db.configCache.get(w.gid).accessRoleId === 'mods' && /can now use the moderation commands/.test(desc(c.last[1])) && /<@&mods>/.test(desc(c.last[1])));
  ok('the change is written to the mod log', w.logs.some(e => e.title === 'Config Changed' && /Access role set to Mods/.test(e.fields.find(f => f.name === 'Change').value)));
  c = await click(w, 'role', { goals: 'a', i: 0, roles: [{ id: w.gid }], ephemeral: true }); ok('@everyone is refused', /@everyone/.test(desc(c.last[1])) && db.configCache.get(w.gid).accessRoleId === 'mods');
  c = await click(w, 'role', { goals: 'a', i: 0, roles: [{ id: 'bot-role', managed: true }], ephemeral: true }); ok('a bot role is refused', /managed or bot/.test(desc(c.last[1])));

  console.log('goal: mod log');
  w = world(); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; c = await click(w, 'mklog', { goals: 'l', i: 0, ephemeral: true }); const mk = w.guild.createdChannels[0];
  ok('Create #mod-log makes a private channel: hidden from @everyone, open to me', mk.name === 'mod-log' && mk.permissionOverwrites.some(o => o.id === w.gid && o.deny.includes(P.ViewChannel)) && mk.permissionOverwrites.some(o => o.id === 'bot' && o.allow.includes(P.SendMessages)) && db.configCache.get(w.gid).logChannelId === 'new1');
  ok('it posts a first message there (and the change itself is logged there too), and the screen says only staff can see it', /Mod log connected/.test(w.guild.channels.cache.get('new1').sent[0].content) && w.guild.channels.cache.get('new1').sent.length === 2 && /only staff/.test(desc(c.last[1])));
  w = world({ access: 'mods' }); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; await click(w, 'mklog', { goals: 'l', i: 0, ephemeral: true });
  ok('with a moderator role set, that role can see it too', w.guild.createdChannels[0].permissionOverwrites.some(o => o.id === 'mods' && o.allow.includes(P.ViewChannel)));
  w = world(); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; w.mkCh('mod-log', CT.GuildText, 'mod-log'); c = await click(w, 'mklog', { goals: 'l', i: 0, ephemeral: true });
  ok('an existing #mod-log is used instead of making a second one', w.guild.createdChannels.length === 0 && db.configCache.get(w.gid).logChannelId === 'mod-log' && /already existed/.test(desc(c.last[1])));
  w = world({ perms: new Set([P.ViewChannel]) }); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; c = await click(w, 'mklog', { goals: 'l', i: 0, ephemeral: true });
  ok('without Manage Channels it says so and creates nothing', /Manage Channels/.test(desc(c.last[1])) && w.guild.createdChannels.length === 0);
  w = world(); const pick = w.mkCh('audit', CT.GuildText, 'audit'); c = await click(w, 'logch', { goals: 'l', i: 0, channels: [pick], ephemeral: true });
  ok('picking an existing channel saves it, posts the connected message, and the screen confirms', db.configCache.get(w.gid).logChannelId === 'audit' && /Mod log connected/.test(pick.sent[0].content) && /now logged to/.test(desc(c.last[1])));
  w = world(); const bad = w.mkCh('locked', CT.GuildText, 'locked', { fail: true }); c = await click(w, 'logch', { goals: 'l', i: 0, channels: [bad], ephemeral: true });
  ok('a channel I cannot post in is saved but the screen warns and says why', db.configCache.get(w.gid).logChannelId === 'locked' && /Saved/.test(desc(c.last[1])) && /could not post/.test(desc(c.last[1])));

  console.log('goal: warning levels');
  w = world(); c = await click(w, 'goals', { values: ['w'] }); ok('with no levels it offers to create the starter ones and names them', /Warning 1, Warning 2, Warning 3/.test(desc(c.last[1])) && ids(c.last[1]).some(x => x.includes(':mkwarn:')));
  c = await click(w, 'mkwarn', { goals: 'w', i: 0, ephemeral: true }); const cfg = await db.getConfig(w.gid), path = Paths.getPath(cfg);
  ok('it creates three roles, three named levels and the escalation', w.guild.roles.createdRoles.map(r => r.name).join() === 'Warning 1,Warning 2,Warning 3' && Paths.warnableLevels(path).length === 3 && path.levels[1].name === 'First warning' && path.levels[3].name === 'Final warning' && path.levels[2].durationDisplay === '14d' && path.escalation.thresholds[1] === 3 && path.escalation.thresholds[2] === 3);
  ok('the roles are not mentionable and each level points at its role', w.guild.roles.createdRoles.every(r => r.mentionable === false) && path.levels[1].roleId === 'role1' && /Created/.test(desc(c.last[1])));
  ok('it is logged', w.logs.some(e => /Starter warning levels created/.test(e.fields?.find(f => f.name === 'Change')?.value ?? '')));
  c = await click(w, 'mkwarn', { goals: 'w', i: 0, ephemeral: true }); ok('pressing it again changes nothing', /already has warning levels/.test(desc(c.last[1])) && w.guild.roles.createdRoles.length === 3);
  c = await click(w, 'goals', { values: ['w'] }); ok('and the step now just says how many levels exist', /3 levels set up/.test(desc(c.last[1])) && !ids(c.last[1]).some(x => x.includes(':mkwarn:')));
  w = world({ perms: new Set([P.ViewChannel]) }); c = await click(w, 'mkwarn', { goals: 'w', i: 0, ephemeral: true }); ok('without Manage Roles it says so and creates nothing', /Manage Roles/.test(desc(c.last[1])) && w.guild.roles.createdRoles.length === 0);
  w = world(); let k = 0; w.guild.roles.create = async o => { if (++k === 2) throw new Error('role limit'); return { id: 'r' + k, name: o.name, toString: () => 'r' }; }; c = await click(w, 'mkwarn', { goals: 'w', i: 0, ephemeral: true });
  ok('if it fails part way it says how far it got', /Stopped after 1 of 3/.test(desc(c.last[1])));

  console.log('goals: reasons, sting, protection');
  w = world(); c = await click(w, 'goals', { values: ['r'] }); ok('reasons: lists the two examples and says where to edit them', /Spamming/.test(desc(c.last[1])) && /Harassing other members/.test(desc(c.last[1])) && /Reasons/.test(desc(c.last[1])));
  c = await click(w, 'goals', { values: ['p'] }); ok('protection: shows spam, cross-channel and scam as on, with the commands to tune them', /Spam:\*\* on/.test(desc(c.last[1])) && /Cross-channel:\*\* on/.test(desc(c.last[1])) && /Scam images:\*\* on/.test(desc(c.last[1])) && /\/scam add/.test(desc(c.last[1])));
  c = await click(w, 'goals', { values: ['s'] }); ok('sting: offers to create the channel', ids(c.last[1]).some(x => x.includes(':mksting:')) && /not set up/.test(desc(c.last[1])));
  c = await click(w, 'mksting', { goals: 's', i: 0, ephemeral: true }); const st = await getStingConfig(w.gid);
  ok('creating it switches the trap on in the new channel and says so', st.enabled && st.channelId === 'new1' && /trap is on/.test(desc(c.last[1])) && w.guild.createdChannels[0].permissionOverwrites[0].allow.includes(P.SendMessages));
  c = await click(w, 'goals', { values: ['s'] }); ok('afterwards the step shows it active and no create button', /active in <#new1>/.test(desc(c.last[1])) && !ids(c.last[1]).some(x => x.includes(':mksting:')));
  w = world({ perms: new Set([P.ViewChannel]) }); c = await click(w, 'mksting', { goals: 's', i: 0, ephemeral: true }); ok('without Manage Channels it says so', /Manage Channels/.test(desc(c.last[1])));

  console.log('Quick-Start');
  w = world(); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; c = await click(w, 'qs'); let q = c.last[1];
  ok('it first shows exactly what it will create, privately, with Do it and Cancel', c.last[0] === 'reply' && /what I will do/.test(title(q)) && /private \*\*#mod-log\*\*/.test(desc(q)) && /Warning 1, Warning 2, Warning 3/.test(desc(q)) && /already on/.test(desc(q)) && /Nothing else is created/.test(desc(q)) && rowsOf(q)[0].components.map(x => x.label).join() === 'Do it,Cancel');
  ok('it says the moderator role is not touched', /Moderator role: not changed/.test(desc(q)));
  w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId;
  c = await click(w, 'qsgo', { ephemeral: true }); const done = c.last[1];
  ok('Do it creates the log channel and the starter levels and reports both', c.last[0] === 'edit' && /Quick-Start finished/.test(title(done)) && /Mod log: <#new1>/.test(desc(done)) && /First warning/.test(desc(done)) && w.guild.createdChannels.length === 1 && w.guild.roles.createdRoles.length === 3);
  c = await click(w, 'qs'); q = c.last[1]; ok('running it again shows there is nothing left to create, with a disabled button', /already set to <#new1>/.test(desc(q)) && /already set up/.test(desc(q)) && rowsOf(q)[0].components[0].disabled === true && /Nothing to create/.test(rowsOf(q)[0].components[0].label));
  w = world({ perms: new Set([P.ViewChannel, P.SendMessages]) }); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; c = await click(w, 'qs'); q = c.last[1];
  ok('without Manage Channels or Manage Roles it says what it skips, and offers nothing to do', /skipped, because I need the "Manage Channels"/.test(desc(q)) && /skipped, because I need the "Manage Roles"/.test(desc(q)) && rowsOf(q)[0].components[0].disabled === true);
  w = world({ perms: new Set([P.ViewChannel, P.SendMessages, P.ManageRoles]) }); w.guild.channels.cache.delete('log'); delete db.configCache.get(w.gid).logChannelId; c = await click(w, 'qsgo', { ephemeral: true });
  ok('with only Manage Roles it still creates the levels and reports the log channel problem', w.guild.roles.createdRoles.length === 3 && /Manage Channels/.test(desc(c.last[1])) && /finished with problems/.test(title(c.last[1])));
  w = world({ access: 'mods' }); c = await click(w, 'qs'); ok('with a moderator role set the plan says it is kept', /Moderator role: <@&mods>/.test(desc(c.last[1])));
  c = await click(w, 'qsgo', { member: nobody }); ok('only people with access can run it', /Only administrators/.test(c.last[1].content) && w.guild.createdChannels.length === 0);

  console.log('/setup');
  w = world(); const rep = []; await runSetup({ interaction: { guild: w.guild, user: adder }, reply: async p => rep.push(p) });
  ok('/setup opens the welcome again, privately, with the same controls', rep[0].flags.includes(64) && /reporting for duty/.test(title(rep[0])) && rowsOf(rep[0]).length === 2 && /Setup opened by/.test(desc(rep[0])));
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
