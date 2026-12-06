const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'); const d = require('discord.js'); const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags, MessagePayload } = d;
const S = SRC + ''; const V = require(S + 'ui/v2');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const json = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const count = c => { const j = json(c); let n = 1; for (const k of j.components ?? []) n += count(k); if (j.accessory) n += 1; if (j.items) n += j.items.length; return n; };
const textOf = c => { const j = json(c); return (j.type === 10 ? j.content.length : 0) + (j.components ?? []).reduce((a, k) => a + textOf(k), 0); };
const totals = p => ({ comps: p.components.reduce((a, c) => a + count(c), 0), chars: p.components.reduce((a, c) => a + textOf(c), 0) });
const row = (...ids) => new ActionRowBuilder().addComponents(ids.map(id => new ButtonBuilder().setCustomId(id).setLabel(id).setStyle(ButtonStyle.Secondary)));
const menu = () => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('m').addOptions(Array.from({ length: 25 }, (_, i) => ({ label: 'o' + i, value: 'v' + i }))));
const resolves = p => { const body = MessagePayload.create({ client: { options: {} }, isMessage: false }, p).resolveBody().body; return body; }; // runs discord.js's own payload validation
(async () => {
  console.log('conversion basics');
  const e = new EmbedBuilder().setColor('#ff0000').setTitle('Scam Image Auto-Removed').setDescription('A message was removed.').addFields({ name: 'User', value: '<@1> (a#1)', inline: true }, { name: 'Channel', value: '<#2>', inline: true }, { name: 'Reason', value: 'Matched a registered image\nsecond line' }).setFooter({ text: 'Police Bot' }).setTimestamp(new Date('2026-11-24T10:00:00Z'));
  let p = V.toV2Payload({ embeds: [e], flags: [MessageFlags.Ephemeral] });
  ok('embeds and content are gone, the V2 flag is set, ephemeral is kept', !('embeds' in p) && !('content' in p) && p.flags.includes(MessageFlags.IsComponentsV2) && p.flags.includes(MessageFlags.Ephemeral));
  const box = json(p.components[0]);
  ok('an embed built red keeps a red side color', box.type === 17 && box.accent_color === 0xE74C3C);
  const kinds = box.components.map(c => c.type);
  ok('text sections divided by separators (10 and 14 alternate)', kinds.every((t, i) => t === (i % 2 ? 14 : 10)));
  const allText = box.components.filter(c => c.type === 10).map(c => c.content).join('\n---\n');
  ok('title is a heading, inline fields share one block, footer and time are a small line', /## Scam Image Auto-Removed/.test(allText) && /\*\*User:\*\* <@1> \(a#1\)\n\*\*Channel:\*\* <#2>/.test(allText) && /-# Police Bot \u00b7 <t:\d+:f>/.test(allText));
  ok('a multi-line field keeps its name on its own line', /\*\*Reason\*\*\nMatched a registered image\nsecond line/.test(allText));
  ok('converted embed text cannot ping anyone', JSON.stringify(p.allowedMentions) === '{"parse":[]}');
  ok('an explicit allowedMentions is left alone', V.toV2Payload({ embeds: [e], allowedMentions: { users: ['1'] } }).allowedMentions.users[0] === '1');
  ok('discord.js accepts the payload', !!resolves(p));
  ok('converting an already converted payload is idempotent', JSON.stringify(V.toV2Payload(p).flags) === JSON.stringify(p.flags) && V.toV2Payload(p).components.length === 1);
  ok('a plain payload with no embeds is untouched', (() => { const x = { content: 'hi', flags: [64] }; return V.toV2Payload(x) === x; })());
  ok('a plain string is untouched', V.toV2Payload('hello') === 'hello');
  ok('content next to an embed becomes a text line above the container', (() => { const q = V.toV2Payload({ content: 'Heads up', embeds: [e] }); return json(q.components[0]).type === 10 && json(q.components[1]).type === 17; })());
  ok('rows stay outside the container, after it', (() => { const q = V.toV2Payload({ embeds: [e], components: [row('a', 'b')] }); return q.components.length === 2 && json(q.components[1]).type === 1; })());

  console.log('limits (40 components, 4000 characters)');
  const big = new EmbedBuilder().setTitle('T'.repeat(256)).setDescription('d'.repeat(4000));
  for (let i = 0; i < 25; i++) big.addFields({ name: 'Field ' + i, value: 'v'.repeat(200) });
  big.setFooter({ text: 'f'.repeat(300) }).setTimestamp();
  for (const [label, rows] of [['no rows', []], ['one button row', [row('a', 'b', 'c', 'd', 'e')]], ['select menu + two button rows', [menu(), row('a', 'b', 'c', 'd', 'e'), row('x', 'y')]], ['five full rows', [row('1','2','3','4','5'), row('1','2','3','4','5'), row('1','2','3','4','5'), row('1','2','3','4','5'), row('1','2','3','4','5')]]]) {
    const q = V.toV2Payload({ embeds: [big], components: rows }), t = totals(q);
    ok(`worst-case embed (25 long fields) with ${label}: ${t.comps} components, ${t.chars} chars`, t.comps <= 40 && t.chars <= 4000);
  }
  const q2 = V.toV2Payload({ embeds: [big, big], components: [row('a')] }), t2 = totals(q2);
  ok(`two worst-case embeds in one message still fit: ${t2.comps} components, ${t2.chars} chars`, t2.comps <= 40 && t2.chars <= 4000);
  ok('the footer survives truncation', /-# f+/.test(json(V.toV2Payload({ embeds: [big] }).components[0]).components.at(-1).content));
  ok('an empty embed still produces a valid container', !!resolves(V.toV2Payload({ embeds: [new EmbedBuilder()] })));
  ok('an embed with only a color still produces a valid container', !!resolves(V.toV2Payload({ embeds: [new EmbedBuilder().setColor('#ff0000')] })));

  console.log('images and authors');
  const withImg = new EmbedBuilder().setTitle('Review').setImage('https://cdn.discordapp.com/attachments/1/2/x.png?ex=1').setAuthor({ name: 'user#1', iconURL: 'https://cdn.discordapp.com/avatars/1/a.png' }).setDescription('desc');
  const qi = V.toV2Payload({ embeds: [withImg], components: [row('a')] }), ji = json(qi.components[0]);
  ok('an image becomes a media gallery in the container', ji.components.some(c => c.type === 12));
  ok('an author icon becomes the first section\'s thumbnail', ji.components[0].type === 9 && ji.components[0].accessory.type === 11);
  ok('discord.js accepts the image payload', !!resolves(qi) && totals(qi).comps <= 40);

  console.log('the bot\'s real embeds');
  const { HELP_KEYS, helpScreen, helpOverviewScreen } = require(S + 'ui/help'); const Mn = require(S + 'mentions'); Mn.setCommands([{ name: 'warning', id: '111111111111111111' }, { name: 'kick', id: '222222222222222222' }, { name: 'config', id: '333333333333333333' }]);
  for (const name of [...HELP_KEYS, 'overview']) { const q = V.toV2Payload(name === 'overview' ? helpOverviewScreen() : helpScreen(name)), t = totals(q); ok(`help page ${name} (built natively): ${t.comps} components, ${t.chars} chars`, t.comps <= 40 && t.chars <= 4000 && !!resolves(q) && !q.embeds); }
  const { warningEmbed } = require(S + 'honeypot/config'); const sw = V.toV2Payload({ embeds: [warningEmbed({ level: 'softban' })] });
  ok('the sting warning embed converts', /RESTRICTED AREA/.test(json(sw.components[0]).components[0].content));

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
