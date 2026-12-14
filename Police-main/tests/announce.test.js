// Where staff messages go (the Notifyer-style routing) and the once-a-day report when the mod log cannot be written to.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const { PermissionFlagsBits: P, ChannelType: CT } = require('discord.js');
const S = SRC + ''; const db = require(S + 'db'); db.pool.query = async () => ({ rows: [], rowCount: 0 });
const { client } = require(S + 'client'); client.user = { tag: 'Police#1', id: 'bot' };
const A = require(S + 'announce'); const H = require(S + 'helpers');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const wait = ms => new Promise(r => setTimeout(r, ms));
// The report is a native Components V2 screen (a container of text blocks), so it is read back as title, description and fields.
const asEmbed = p => { const c = j(p.components[0]), blocks = c.components.filter(x => x.type === 10).map(x => x.content), [head, ...rest] = blocks;
  return { title: (head.match(/^## (.*)$/m) ?? [])[1], description: head.replace(/^## .*\n?/, ''), color: c.accent_color, fields: rest.filter(b => /^\*\*/.test(b)).map(b => { const m = b.match(/^\*\*(.*?)\*\*\n([\s\S]*)$/); return { name: m[1], value: m[2] }; }) }; };
const admins = { id: 'admins', permissions: { has: f => f === P.Administrator || f === P.ManageMessages } }, plain = { id: 'plain', permissions: { has: () => false } };
const codeErr = code => Object.assign(new Error('boom'), { code });
let n = 0;
function world({ botCan = true, owner = true } = {}) {
  const gid = 'A' + (++n), dms = [], guild = { id: gid, name: 'The Corner', roles: { everyone: { id: gid, permissions: { has: () => false } }, cache: new Map([['admins', admins], ['plain', plain]]) },
    members: { me: { id: 'bot', permissions: { has: () => true } } }, channels: { cache: new Map() }, fetchOwner: async () => { if (!owner) throw new Error('gone'); return { user: { id: 'owner', tag: 'owner#1', send: async p => { if (guild.dmFails) throw new Error('closed'); dms.push(p); } } }; } };
  const ch = (id, { name = id, hidden = false, viewers = [], can = botCan, type = CT.GuildText, fail = null } = {}) => { const c = { id, name, type, sent: [], toString: () => `<#${id}>`, permissionsFor: t => ({ has: f => { const w = t?.id; if (w === 'bot') return can; if (w === gid) return !hidden; if (w === 'viewer') return !viewers.includes('blind'); return viewers.includes(w); } }),
      send: async p => { if (fail) throw fail; c.sent.push(p); return { id: 'm' }; } }; guild.channels.cache.set(id, c); return c; };
  db.configCache.set(gid, {}); return { gid, guild, ch, dms };
}
(async () => {
  console.log('finding the staff channel');
  let w = world(); w.ch('general'); w.ch('lobby'); w.ch('staff-chat', { hidden: true, viewers: ['admins'] }); w.ch('secret', { hidden: true, viewers: ['admins'] });
  ok('a staff-only private channel is chosen, preferring a staff-like name', A.findAnnouncementChannel(w.guild).id === 'staff-chat');
  w = world(); w.ch('general'); w.ch('plain-hidden', { hidden: true, viewers: ['plain'] }); w.ch('team-mod', { hidden: true, viewers: ['plain'] });
  ok('with no staff-only channel, any hidden channel, again preferring a staff-like name', A.findAnnouncementChannel(w.guild).id === 'team-mod');
  w = world(); w.ch('lobby'); w.ch('general'); w.ch('news'); ok('with nothing hidden, a staff-like or general channel', A.findAnnouncementChannel(w.guild).id === 'general');
  w = world(); w.ch('lobby'); w.ch('news'); ok('and otherwise the first channel I can post in', A.findAnnouncementChannel(w.guild).id === 'lobby');
  w = world(); w.ch('staff', { hidden: true, viewers: ['admins'], can: false }); w.ch('general'); ok('channels I cannot post in are never chosen', A.findAnnouncementChannel(w.guild).id === 'general');
  w = world(); w.ch('voice', { type: CT.GuildVoice }); ok('voice channels are not candidates', A.findAnnouncementChannel(w.guild) === null);
  w = world(); w.ch('news', { type: CT.GuildAnnouncement }); ok('announcement channels are', A.findAnnouncementChannel(w.guild).id === 'news');
  w = world(); w.guild.members.me = null; w.ch('general'); ok('without my own member there is nothing to choose', A.findAnnouncementChannel(w.guild) === null);
  w = world(); w.ch('staff', { hidden: true, viewers: ['admins'] }); w.ch('general'); ok('a channel can be excluded (the broken one)', A.findAnnouncementChannel(w.guild, { exclude: 'staff' }).id === 'general');
  w = world(); w.ch('staff', { hidden: true, viewers: ['admins', 'blind'] }); w.ch('general'); ok('with a viewer, channels they cannot read are skipped', A.findAnnouncementChannel(w.guild, { viewer: { id: 'viewer' } }).id === 'general' && A.findAnnouncementChannel(w.guild).id === 'staff');
  w = world(); w.ch('staff', { hidden: true, viewers: ['admins', 'blind'] }); ok('and if they can read none, there is no channel', A.findAnnouncementChannel(w.guild, { viewer: { id: 'viewer' } }) === null);
  w = world(); w.ch('staff', { hidden: true, viewers: [] }); w.ch('general'); ok('a hidden channel nobody can read is not "staff only" (it needs at least one staff viewer role)', A.findAnnouncementChannel(w.guild).id === 'staff');

  console.log('delivering');
  w = world(); const c1 = w.ch('staff'); let r = await A.deliver({ content: 'hi' }, { channel: c1, users: [] });
  ok('a message goes to the channel, with nobody pinged', r.channel === c1 && JSON.stringify(c1.sent[0].allowedMentions) === JSON.stringify({ parse: [] }));
  const u1 = { id: 'u1', dms: [], send: async function (p) { this.dms.push(p); } }, u2 = { id: 'u2', dms: [], send: async function (p) { this.dms.push(p); } };
  w = world(); r = await A.deliver({ content: 'hi' }, { channel: w.ch('broken', { fail: codeErr(50013) }), users: [u1, u2], dmPayload: { content: 'dm' } });
  ok('a failing channel falls through to the first user, with the DM version', r.user === u1 && u1.dms[0].content === 'dm' && !u2.dms.length);
  const bad = { id: 'bad', send: async () => { throw new Error('closed'); } }; r = await A.deliver({ content: 'hi' }, { users: [null, bad, () => u2] });
  ok('empty entries and closed DMs are skipped, and a function is resolved only when needed', r.user === u2);
  let called = 0; r = await A.deliver({ content: 'hi' }, { channel: w.ch('fine'), users: [() => { called++; return u1; }] }); ok('a lookup function is not called when the channel worked', !called && r.channel);
  ok('nothing works: null, no exception', (await A.deliver({ content: 'x' }, { users: [bad, null] })) === null);

  console.log('the mod-log failure report');
  const setup = ({ failWith = codeErr(50013), staff = true, owner = true } = {}) => { const x = world({ owner }); x.log = x.ch('mod-log', { fail: failWith }); db.configCache.get(x.gid).logChannelId = 'mod-log'; x.staff = staff ? x.ch('staff-chat', { hidden: true, viewers: ['admins'] }) : null; A.lastReport.clear(); return x; };
  const fire = async x => { await H.logMod(x.guild, x.gid, new (require('discord.js').EmbedBuilder)().setTitle('T')); await wait(60); };
  const rep = x => (x.staff?.sent ?? []).filter(p => !p.embeds).map(asEmbed).filter(e => /mod log/.test(e.title));
  w = setup(); await fire(w); let e = rep(w)[0];
  ok('when I cannot post in the log channel, the staff channel gets one report', rep(w).length === 1 && e.color === 0xE74C3C && !w.staff.sent[0].embeds && /couldn't write to the mod log/.test(e.title) && /The Corner/.test(e.description));
  ok('it says what is wrong and how to fix it, and warns that entries are not stored', e.fields.map(f => f.name).join() === "What's wrong,How to fix it" && /Manage|permission|Missing/i.test(e.fields[0].value) && /\/config settings/.test(e.fields[1].value) && /not stored/.test(e.description));
  ok('it names the permissions I am missing in that channel', (() => { const x = setup(); x.log.permissionsFor = () => ({ has: f => f !== P.SendMessages }); return /Send Messages/.test(A.describeLogProblem(x.guild, x.log, codeErr(50013)).problem); })());
  ok('and has a button that opens the channel', JSON.stringify(w.staff.sent[0].components.map(j)).includes('discord.com/channels/' + w.gid + '/mod-log'));
  await fire(w); await fire(w); ok('more failures the same day send no more reports', rep(w).length === 1);
  ok('the report is remembered in the saved config, so a restart does not repeat it', typeof db.configCache.get(w.gid).logFailureReported['mod-log'] === 'number');
  A.lastReport.clear(); await fire(w); ok('even after a restart (memory cleared) it is not repeated within a day', rep(w).length === 1);
  db.configCache.get(w.gid).logFailureReported['mod-log'] -= 25 * 3600e3; A.lastReport.clear(); await fire(w); ok('a day later it reports again', rep(w).length === 2);
  w = setup(); await Promise.all([fire(w), fire(w), fire(w)]); ok('several entries failing at the same instant make one report', rep(w).length === 1);
  w = setup({ staff: false }); await fire(w); ok('with no staff channel the owner gets it by DM', w.dms.length === 1 && /mod log/.test(asEmbed(w.dms[0]).title));
  w = setup({ staff: false }); w.log.hidden = true; w.guild.channels.cache.delete('mod-log'); const lonely = w.ch('mod-log', { hidden: true, viewers: ['admins'], fail: codeErr(50013) }); await fire(w);
  ok('the broken channel itself is never used for the report, even if it is the best staff channel', lonely.sent.length === 0 && w.dms.length === 1);
  w = setup({ failWith: codeErr(50001) }); await fire(w); ok('Missing Access is reported too', rep(w).length === 1);
  w = setup(); w.guild.channels.cache.delete('mod-log'); w.guild.channels.fetch = async () => { throw codeErr(10003); }; await fire(w); e = rep(w)[0];
  ok('a deleted log channel is reported as gone, with no useless button', e && /no longer exists/.test(e.fields[0].value) && w.staff.sent[0].components.length === 1);
  w = setup({ failWith: new Error('socket hang up') }); await fire(w); ok('temporary errors (no Discord code) are not reported', rep(w).length === 0 && w.dms.length === 0);
  w = setup(); db.configCache.get(w.gid).logChannelId = undefined; await fire(w); ok('no log channel set means nothing to report', rep(w).length === 0);
  w = setup(); const t = await H.deliverLog(w.guild, w.gid, { content: 'x' }, { report: false }); await wait(40); ok('deliverLog with report:false (used by the settings screens that show the error themselves) sends no report', t.error && rep(w).length === 0);
  w = setup({ staff: false, owner: false }); await fire(w); ok('if nobody can be told, nothing crashes and the next failure may try again', A.lastReport.size === 0);
  w = setup({ staff: false }); w.guild.dmFails = true; await fire(w); ok('closed owner DMs are handled the same way', w.dms.length === 0 && A.lastReport.size === 0);
  w = setup(); w.guild.channels.cache.get('mod-log').send = undefined; await fire(w); ok('a log channel that is not a text channel is reported as such', /not a text channel/.test(rep(w)[0]?.fields[0].value ?? ''));
  const log = await H.logMod(world().guild, 'nope', new (require('discord.js').EmbedBuilder)()); ok('logMod itself still never throws and returns null on failure', log === null);
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 6).join('\n')); process.exit(1); });
