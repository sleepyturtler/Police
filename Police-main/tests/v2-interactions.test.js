const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const d = require('discord.js'); const { EmbedBuilder, MessageFlags: F, MessageFlagsBitField } = d;
const S = SRC + ''; const V = require(S + 'ui/v2');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const json = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const isV2 = p => [].concat(p?.flags ?? []).includes(F.IsComponentsV2);
const emb = t => new EmbedBuilder().setColor('#00ff00').setTitle(t).setDescription('body');
function fake({ messageFlags = null, deferred = false } = {}) {
  const calls = []; const i = { deferred, message: messageFlags === null ? null : { flags: new MessageFlagsBitField(messageFlags) } };
  for (const m of ['reply', 'update', 'editReply', 'followUp', 'deferReply', 'deferUpdate']) i[m] = async (p) => { calls.push({ m, p }); };
  return { i: V.wrapInteraction(i), calls };
}
(async () => {
  console.log('slash command, deferred then edited');
  let { i, calls } = fake();
  await i.deferReply({ flags: [F.Ephemeral] });
  ok('every deferred reply is created as V2 and keeps ephemeral', calls[0].p.flags.includes(F.IsComponentsV2) && calls[0].p.flags.includes(F.Ephemeral));
  await i.editReply({ embeds: [emb('Result')], components: [] });
  ok('the edit that finishes it becomes a container', isV2(calls[1].p) && json(calls[1].p.components[0]).type === 17 && !('embeds' in calls[1].p));
  await i.editReply({ content: '\u274c Failed.', embeds: [], components: [] });
  ok('a text-only ending becomes a V2 text message (no content key, no embeds)', isV2(calls[2].p) && !('content' in calls[2].p) && !('embeds' in calls[2].p) && json(calls[2].p.components[0]).type === 10 && /Failed/.test(json(calls[2].p.components[0]).content));
  await i.editReply('plain string ending');
  ok('editReply with a bare string also works', isV2(calls[3].p) && /plain string ending/.test(json(calls[3].p.components[0]).content));
  ok('wrapping twice does not double wrap', (() => { const n = calls.length; V.wrapInteraction(i); return calls.length === n; })());

  console.log('slash command, immediate reply');
  ({ i, calls } = fake());
  await i.reply({ embeds: [emb('Now')], flags: [F.Ephemeral] });
  ok('an embed reply becomes a V2 container and stays ephemeral', isV2(calls[0].p) && calls[0].p.flags.includes(F.Ephemeral));
  await i.followUp({ content: 'a follow-up note', flags: [F.Ephemeral] });
  ok('a plain follow-up stays plain (it is a separate message)', !isV2(calls[1].p) && calls[1].p.content === 'a follow-up note');
  await i.editReply({ embeds: [emb('Edited')] });
  ok('editing the V2 reply afterwards still converts', isV2(calls[2].p));
  ({ i, calls } = fake());
  await i.reply({ content: 'Server only.', flags: [F.Ephemeral] });
  ok('a plain-text error reply is left as plain text', !isV2(calls[0].p) && calls[0].p.content === 'Server only.');
  await i.editReply({ embeds: [emb('late')] });
  ok('editing a plain reply keeps embeds (a message cannot become V2 later)', !isV2(calls[1].p) && calls[1].p.embeds.length === 1);

  console.log('component interactions');
  ({ i, calls } = fake({ messageFlags: F.IsComponentsV2 | F.Ephemeral }));
  await i.update({ embeds: [emb('Updated')], components: [] });
  ok('update on a V2 message converts', isV2(calls[0].p) && json(calls[0].p.components[0]).type === 17);
  await i.update({ content: '\u274c Confirmation expired.', embeds: [], components: [] });
  ok('update with only text on a V2 message becomes a V2 text message', isV2(calls[1].p) && !('content' in calls[1].p));
  ({ i, calls } = fake({ messageFlags: F.IsComponentsV2 }));
  await i.deferUpdate(); await i.editReply({ embeds: [emb('After defer')] });
  ok('deferUpdate then editReply on a V2 message converts', isV2(calls[1].p));
  ({ i, calls } = fake({ messageFlags: F.Ephemeral }));
  await i.update({ embeds: [emb('Legacy')], components: [] });
  ok('update on a message sent BEFORE this update keeps its embeds instead of failing', !isV2(calls[0].p) && calls[0].p.embeds.length === 1);
  await i.deferUpdate(); await i.editReply({ embeds: [emb('Legacy 2')] });
  ok('deferUpdate then editReply on a legacy message also keeps embeds', !isV2(calls[2].p));
  ({ i, calls } = fake({ messageFlags: F.Ephemeral }));
  await i.deferReply({ flags: [F.Ephemeral] }); await i.editReply({ embeds: [emb('New reply from an old button')] });
  ok('a button on a legacy message can still open a NEW V2 reply', isV2(calls[0].p) && isV2(calls[1].p));
  ok('an interaction without reply methods (autocomplete) wraps without error', !!V.wrapInteraction({ respond: async () => {} }));

  console.log('channel, DM and edit sends (patched classes)');
  class Base { async send(p) { return p; } } class Text extends Base {} class DM extends Base {} class UserLike { async send(p) { return new DM().send(p); } }
  class Msg { constructor(flags) { this.flags = new MessageFlagsBitField(flags); } async edit(p) { return p; } async reply(p) { return p; } }
  V.install({ TextChannel: Text, DMChannel: DM, User: UserLike, Message: Msg });
  let out = await new Text().send({ embeds: [emb('To a channel')] });
  ok('channel.send converts (the method lives on a parent class)', isV2(out) && json(out.components[0]).type === 17);
  out = await new UserLike().send({ embeds: [emb('DM')] });
  ok('user.send converts exactly once even though it forwards to the DM channel', isV2(out) && out.components.length === 1 && out.flags.filter(f => f === F.IsComponentsV2).length === 1);
  V.install({ TextChannel: Text, DMChannel: DM, User: UserLike, Message: Msg });
  out = await new Text().send({ embeds: [emb('Again')] });
  ok('installing twice does not double wrap', out.components.length === 1);
  out = await new Msg(F.IsComponentsV2).edit({ embeds: [emb('edit')] });
  ok('editing a V2 message converts', isV2(out));
  out = await new Msg(0).edit({ embeds: [emb('edit legacy')] });
  ok('editing a message sent before this update keeps its embeds', !isV2(out) && out.embeds.length === 1);
  out = await new Msg(0).reply({ embeds: [emb('reply')] });
  ok('message.reply converts', isV2(out));

  console.log('the real discord.js classes, network stubbed');
  let body = null; const client = { options: {}, rest: { post: async (route, { body: b }) => { body = b; return { id: '9', channel_id: '1' }; } } };
  const ch = Object.create(d.TextChannel.prototype); Object.defineProperty(ch, 'client', { value: client }); Object.defineProperty(ch, 'id', { value: '1' }); ch.messages = { cache: { get: () => ({ id: '9' }) }, _add: x => x };
  require(S + 'client'); // installs the patches on the real classes
  await ch.send({ embeds: [emb('Real send').addFields({ name: 'User', value: '<@123>', inline: true })], components: [] });
  ok('real TextChannel.send posts a V2 body: flag set, no embeds, no content', body && (body.flags & F.IsComponentsV2) && !body.embeds && !body.content);
  ok('the real body has a dark blue container and suppresses pings', body.components[0].type === 17 && body.components[0].accent_color === 0x1E40AF && JSON.stringify(body.allowed_mentions) === '{"parse":[]}');
  let dmBody = null; const user = Object.create(d.User.prototype); user.createDM = async () => ({ send: async p => { dmBody = p; } });
  await user.send({ embeds: [emb('Real DM')] });
  ok('real User.send hands a V2 payload to the DM channel', isV2(dmBody) && !dmBody.embeds);

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 4).join('\n')); process.exit(1); });
