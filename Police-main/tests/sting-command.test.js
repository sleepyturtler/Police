const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { Collection, PermissionFlagsBits: P, EmbedBuilder, ChannelType } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const { runSting } = require(S + 'commands/sting'); const { handleSting, renderSting } = require(S + 'sting-panel');
const { getStingConfig, isStingChannel } = require(S + 'honeypot/config'); const handler = require(S + 'component-handlers/sting');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const E = (c, t) => new EmbedBuilder().setColor(c).setTitle(t).setTimestamp();
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const perm = (...l) => { const s = new Set(l); return { has: x => Array.isArray(x) ? x.every(y => s.has(y)) : s.has(x) }; };
const ALL = [P.ManageChannels, P.BanMembers, P.ManageMessages, P.ModerateMembers, P.ViewChannel, P.SendMessages, P.KickMembers];
const admin = { permissions: { has: () => true }, roles: { cache: new Map() } }, nobody = { permissions: { has: () => false }, roles: { cache: new Map() } };
let gcount = 0;
function setup(botPerms = ALL) {
  const gid = 'gs' + (++gcount), posted = [], created = [], logs = [], deleted = [];
  const mkCh = id => ({ id, toString: () => `<#${id}>`, name: id, send: async o => { posted.push({ id, o }); return { id: 'w' + posted.length }; }, messages: { fetch: async () => null, delete: async m => { deleted.push(m); } }, permissionsFor: () => perm(P.ViewChannel, P.SendMessages) });
  const existing = mkCh('existing'), logCh = { id: 'log', send: async o => { logs.push(j(o.embeds[0])); return { id: 'l' }; } };
  const guild = { id: gid, roles: { everyone: { id: gid } }, members: { me: { permissions: perm(...botPerms), permissionsIn: () => perm(...botPerms) } },
    channels: { cache: new Map([['existing', existing], ['log', logCh]]), create: async o => { created.push(o); const c = mkCh('newch'); guild.channels.cache.set('newch', c); return c; } } };
  db.configCache.set(gid, { logChannelId: 'log' });
  const user = { tag: 'a#1', toString: () => '<@a>' };
  const run = async (sub, opts = {}) => { let out; const interaction = { guild, user, options: { getSubcommand: () => sub, getString: n => opts[n] ?? null }, deferReply: async () => {} };
    await runSting({ interaction, guildId: gid, E, reply: async o => { out = typeof o === 'string' ? { content: o } : o; } }); return out; };
  // One click on the panel: returns what the handler answered with (the last update or edit, or a reply).
  const click = async (action, { values, channel, fields, member = admin } = {}) => {
    const calls = []; const i = { customId: `st:${gid}:${action}`, guild, user, member, values, channels: new Collection(channel ? [[channel.id, channel]] : []), deferred: false, fields: { getTextInputValue: k => (fields ?? {})[k] ?? '' },
      update: async p => calls.push(['update', p]), reply: async p => calls.push(['reply', p]), showModal: async m => calls.push(['modal', m]), deferUpdate: async () => { i.deferred = true; calls.push(['defer']); }, editReply: async p => calls.push(['edit', p]) };
    await handleSting(i); await new Promise(r => setTimeout(r, 5)); return { calls, last: calls.at(-1), i };
  };
  return { gid, run, click, posted, created, logs, deleted, guild, existing };
}
const fieldv = (o, n) => o.embeds[0].toJSON().fields.find(f => f.name === n)?.value;
const body = c => c.last[1];
const rows = o => o.components.map(j);
(async () => {
  console.log('/sting view and setup');
  let t = setup(); let r = await t.run('view');
  ok('view before setup says not set / off', fieldv(r, 'Status') === 'Off' && /Not set/.test(fieldv(r, 'Channel')));
  ok('the panel has a level menu, a channel menu and five buttons', rows(r).length === 3 && rows(r)[0].components[0].type === 3 && rows(r)[1].components[0].type === 8 && rows(r)[2].components.length === 5 && rows(r)[2].components.every(c => c.type === 2));
  ok('every control id is st:<guild>:<action>', rows(r).flatMap(x => x.components).every(c => c.custom_id.startsWith(`st:${t.gid}:`) && c.custom_id.length <= 100));
  ok('the level menu lists the four punishments and marks the current one (softban)', rows(r)[0].components[0].options.map(o => o.value).join() === 'delete,timeout,softban,ban' && rows(r)[0].components[0].options.find(o => o.default).value === 'softban');
  ok('the view reply is ephemeral', r.flags?.includes(64));
  r = await t.run('setup', { name: 'My Honey Pot!!' });
  ok('setup creates a visible-to-everyone channel', t.created.length === 1 && t.created[0].permissionOverwrites[0].allow.includes(P.SendMessages) && t.created[0].permissionOverwrites[0].allow.includes(P.ViewChannel));
  ok('name is sanitised', t.created[0].name === 'my-honey-pot');
  ok('config saved and channel recognised as the trap', (await getStingConfig(t.gid)).enabled && await isStingChannel(t.gid, 'newch'));
  ok('warning embed posted in the new channel, mentioning the softban default', /softban|removed from the server/i.test(t.posted[0].o.embeds[0].toJSON().description));
  ok('setup ends on the same panel, with the same controls and the new channel shown', r.embeds[0].toJSON().title === 'Sting Operation Active' && rows(r).length === 3 && rows(r)[2].components.length === 5 && /newch/.test(fieldv(r, 'Channel')) && fieldv(r, 'Status') === 'Active');
  await new Promise(x => setTimeout(x, 5));
  ok('setup is written to the mod log', t.logs.some(e => e.title === 'Config Changed' && /Sting channel .* created/.test(e.fields.find(f => f.name === 'Change').value)));
  ok('the old subcommands are gone', !['channel', 'action', 'options', 'disable'].some(n => require(S + 'commands/definitions').commandBuilders.find(c => c.name === 'sting').toJSON().options.some(o => o.name === n)));

  console.log('the panel controls');
  ok('the handler claims st: ids and nothing else', handler.matches({ customId: `st:${t.gid}:level` }) && !handler.matches({ customId: 'wf:1:path' }) && !handler.matches({ customId: 'cs:1:dm' }));
  let c = await t.click('level', { values: ['ban'] });
  ok('the level menu changes the level and the panel shows it', (await getStingConfig(t.gid)).level === 'ban' && /Ban/.test(fieldv(body(c), 'Level')) && rows(body(c))[0].components[0].options.find(o => o.default).value === 'ban');
  ok('it re-edits the warning text posted in the channel (a new message here, as none was stored)', t.posted.length >= 2 && /permanently|ban/i.test(t.posted.at(-1).o.embeds[0].toJSON().description));
  c = await t.click('level', { values: ['nonsense'] }); ok('an unknown level is refused', /Unknown level/.test(body(c).embeds[0].toJSON().description) && (await getStingConfig(t.gid)).level === 'ban');
  c = await t.click('level', { values: ['delete'] }); ok('delete-only level', (await getStingConfig(t.gid)).level === 'delete');
  c = await t.click('timeout'); const m = c.calls[0][1].toJSON();
  ok('Timeout length opens a pop-up with the current length filled in', c.calls[0][0] === 'modal' && m.custom_id === `st:${t.gid}:timeoutmodal` && m.components[0].components[0].value === '1d');
  c = await t.click('timeoutmodal', { fields: { duration: '12h' } });
  ok('submitting stores a 12h timeout and the panel shows it, noting it only applies to the timeout level', (await getStingConfig(t.gid)).timeoutMs === 12 * 3600e3 && fieldv(body(c), 'Timeout length').startsWith('12h') && /only used/.test(fieldv(body(c), 'Timeout length')));
  c = await t.click('timeoutmodal', { fields: { duration: 'forever' } }); ok('forever is rejected as a timeout length', /Invalid timeout/.test(body(c).embeds[0].toJSON().description) && (await getStingConfig(t.gid)).timeoutMs === 12 * 3600e3);
  c = await t.click('timeoutmodal', { fields: { duration: '40d' } }); ok('over 28 days is rejected', /28 days/.test(body(c).embeds[0].toJSON().description));
  c = await t.click('rename'); ok('daily rename switches on', (await getStingConfig(t.gid)).dailyRename === true && fieldv(body(c), 'Daily rename') === 'On' && /Daily rename: On/.test(rows(body(c))[2].components[3].label));
  c = await t.click('warnmsg'); ok('the warning message switches off and the posted message is deleted', (await getStingConfig(t.gid)).warningMessage === false && fieldv(body(c), 'Warning message') === 'Off' && t.deleted.length === 1);
  c = await t.click('warnmsg'); ok('and back on, posting it again', (await getStingConfig(t.gid)).warningMessage === true && fieldv(body(c), 'Warning message') === 'Posted in the channel');
  c = await t.click('channel', { channel: t.existing });
  ok('the channel menu switches the trap to an existing channel and switches it on', await isStingChannel(t.gid, 'existing') && !await isStingChannel(t.gid, 'newch') && /existing/.test(fieldv(body(c), 'Channel')));
  c = await t.click('toggle'); ok('the On/Off button turns the trap off, leaving the channel set', !await isStingChannel(t.gid, 'existing') && fieldv(body(c), 'Status') === 'Off' && /existing/.test(fieldv(body(c), 'Channel')) && /Sting: Off/.test(rows(body(c))[2].components[0].label));
  c = await t.click('toggle'); ok('and on again', await isStingChannel(t.gid, 'existing'));
  c = await t.click('view'); ok('Refresh redraws the panel', body(c).embeds.length === 1 && rows(body(c)).length === 3);
  await new Promise(x => setTimeout(x, 10));
  const titles = t.logs.map(e => e.fields?.find(f => f.name === 'Change')?.value ?? '');
  ok('every change was written to the mod log, with who did it', ['Level set to Ban', 'Timeout length set to 12h', 'Daily rename turned on', 'Warning message turned off', 'Sting channel set to', 'Sting turned off', 'Sting turned on'].every(x => titles.some(v => v.includes(x))) && t.logs.every(e => e.fields.find(f => f.name === 'Moderator')?.value === '<@a>'));
  let t2 = setup(); c = await t2.click('toggle'); ok('turning it on with no channel is refused and says what to do', /Pick a channel first/.test(body(c).embeds[0].toJSON().description) && !(await getStingConfig(t2.gid)).enabled);

  console.log('permissions');
  c = await t.click('level', { values: ['ban'], member: nobody }); ok('someone without access is refused and nothing changes', c.last[0] === 'reply' && /No permission/.test(c.last[1].content) && (await getStingConfig(t.gid)).level === 'delete');
  c = await t.click('toggle', { member: nobody }); ok('that holds for every control', c.last[0] === 'reply' && await isStingChannel(t.gid, 'existing'));
  { const calls = []; const i = { customId: 'st:OTHER:toggle', guild: t.guild, user: t.guild, member: admin, update: async () => {}, reply: async p => calls.push(p) }; await handleSting(i); ok('an id from another server is refused', /Invalid/.test(calls[0].content)); }
  t = setup([P.BanMembers]); r = await t.run('setup');
  ok('setup without Manage Channels explains and creates nothing', /Manage Channels/.test(r.content) && t.created.length === 0);
  t = setup([P.ManageChannels]); await t.run('setup'); c = await t.click('level', { values: ['ban'] });
  ok('the panel warns when the level needs a permission the bot lacks', /Ban Members/.test(fieldv(body(c), '⚠️ Needs attention')));
  t = setup(); await t.click('channel', { channel: t.existing }); await t.click('level', { values: ['delete'] }); t.guild.members.me.permissionsIn = () => perm(P.ViewChannel); r = await renderSting(t.guild);
  ok('and when it cannot manage messages in the sting channel', /Manage Messages/.test(fieldv(r, '⚠️ Needs attention')));
  t = setup(); await t.click('channel', { channel: t.existing }); t.guild.channels.cache.delete('existing'); r = await renderSting(t.guild);
  ok('and when the channel was deleted, without crashing', /no longer exists/.test(fieldv(r, '⚠️ Needs attention')) && rows(r)[1].components[0].default_values === undefined);
  const heavy = renderSting(t.guild); const V = require(S + 'ui/v2'); const v = V.toV2Payload(await heavy);
  ok('the panel converts to a valid Components V2 message', Array.isArray(v.components) && v.components.length > 0);
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
