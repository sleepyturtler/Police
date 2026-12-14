// Clickable command mentions: the registry, the native help screens, and a guard that keeps raw `/command` text out of the bot's messages.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'), fs = require('fs'), path = require('path'); const { Collection } = require('discord.js');
const S = SRC + ''; const M = require(S + 'mentions'); const { HELP_KEYS, helpOverviewScreen, helpScreen, helpRows } = require(S + 'ui/help'); const V = require(S + 'ui/v2'); const { commandBuilders } = require(S + 'commands/definitions');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const j = c => (typeof c?.toJSON === 'function' ? c.toJSON() : c);
const texts = p => { const out = []; const walk = x => { x = j(x); if (x.type === 10) out.push(x.content); (x.components ?? []).forEach(walk); if (x.accessory) walk(x.accessory); }; (p.components ?? []).forEach(walk); return out.join('\n'); };
const IDS = { warning: '100000000000000001', kick: '100000000000000002', config: '100000000000000003', ban: '100000000000000004', timeout: '100000000000000005', channel: '100000000000000006', setup: '100000000000000007', sting: '100000000000000008', scam: '100000000000000009', crosspost: '100000000000000010', invite: '100000000000000011', escalation: '100000000000000012', note: '100000000000000013', mywarnings: '100000000000000014', userinfo: '100000000000000015' };
console.log('the registry');
ok('before any ID is known a command shows as inline code, so a message is never wrong, only not clickable', M.cmd('kick') === '`/kick`' && M.cmd('config warnings') === '`/config warnings`' && !M.known());
ok('plain() is the same words with no markup at all', M.plain('kick') === '/kick' && M.plain('/config warnings') === '/config warnings');
ok('IDs are read from a discord.js collection (what registering the commands returns)', M.setCommands(new Collection(Object.entries(IDS).map(([name, id]) => [id, { id, name }]))) === Object.keys(IDS).length && M.known());
ok('a command becomes a clickable mention', M.cmd('kick') === `</kick:${IDS.kick}>`);
ok('a subcommand uses its own full name with the parent command\'s ID', M.cmd('config warnings') === `</config warnings:${IDS.config}>` && M.cmd('channel clear') === `</channel clear:${IDS.channel}>`);
ok('a leading slash and stray spaces are ignored', M.cmd('/kick') === `</kick:${IDS.kick}>` && M.cmd('  kick  ') === `</kick:${IDS.kick}>`);
ok('a command that does not exist falls back to inline code', M.cmd('nope') === '`/nope`' && M.cmd('nope sub') === '`/nope sub`');
ok('setting the IDs again replaces the old ones (a re-registered command keeps working, a removed one falls back)', M.setCommands([{ id: '9', name: 'kick' }]) === 1 && M.cmd('kick') === '</kick:9>' && M.cmd('config warnings') === '`/config warnings`');
ok('bad input is ignored without throwing', M.setCommands(null) === 0 && M.setCommands([{ name: 'x' }, null, { id: '1' }]) === 0 && !M.known());
M.setCommands(Object.entries(IDS).map(([name, id]) => ({ id, name })));

console.log('help screens (built natively, not converted from embeds)');
const mention = (c, sub) => `</${sub ? `${c} ${sub}` : c}:${IDS[c]}>`;
for (const key of HELP_KEYS) { const p = helpScreen(key), t = texts(p), c = j(p.components[0]); ok(`${key}: one container then two button rows, no embeds, blue accent`, !p.embeds && !p.content && c.type === 17 && c.accent_color === V.BLUE && p.components.slice(1).every(x => j(x).type === 1) && p.components.length === 3); }
ok('help_warn: commands are clickable mentions, not inline code', texts(helpScreen('help_warn')).includes(mention('warning', 'give')) && !/`\/warning give`/.test(texts(helpScreen('help_warn'))));
ok('help_mod: a mention inside a sentence works too (kick points at ban give)', texts(helpScreen('help_mod')).includes(`like ${mention('ban', 'give')}.`) && texts(helpScreen('help_mod')).includes(`${mention('channel', 'lock')} / `));
ok('help_features: the commands it names are mentions', ['sting view', 'sting setup', 'scam config', 'crosspost config'].every(c => texts(helpScreen('help_features')).includes(`</${c}:${IDS[c.split(' ')[0]]}>`)));
ok('option names stay as code (they are not commands)', /`delete_messages`/.test(texts(helpScreen('help_mod'))) && /`level`/.test(texts(helpScreen('help_warn'))));
ok('the storage page lists tables in bold, not as commands', /\*\*warnings\*\*/.test(texts(helpScreen('help_storage'))) && !/<\//.test(texts(helpScreen('help_storage'))));
ok('the overview names the support server and has the same buttons', /Support Server/.test(texts(helpOverviewScreen())) && helpOverviewScreen().components.length === 3);
ok('an unknown help page is null', helpScreen('help_nope') === null);
ok('the page button that is open is green, others blue or grey, and Back appears only on a page', (() => { const rows = helpRows('help_mod').map(j); const all = rows.flatMap(r => r.components); return all.find(b => b.custom_id === 'help_mod').style === 3 && all.some(b => b.custom_id === 'help_back') && !helpRows().flatMap(r => j(r).components).some(b => b.custom_id === 'help_back'); })());
M.setCommands([]);
ok('with no IDs known every help page still renders, with the commands as inline code', HELP_KEYS.every(k => { const t = texts(helpScreen(k)); return !/<\/[a-z ]+:\d+>/.test(t); }) && /`\/kick`/.test(texts(helpScreen('help_mod'))));
M.setCommands(Object.entries(IDS).map(([name, id]) => ({ id, name })));
ok('every page fits Discord\'s Components V2 limits', HELP_KEYS.every(k => { const q = V.toV2Payload(helpScreen(k)); const n = JSON.stringify(q.components.map(j)).match(/"type":/g).length; return texts(q).length <= 4000 && n <= 40; }));

console.log('every command the help pages name exists');
const real = new Set(); for (const b of commandBuilders) { const d = b.toJSON(); real.add(d.name); for (const o of d.options ?? []) if (o.type === 1) real.add(`${d.name} ${o.name}`); }
const named = new Set(); for (const k of HELP_KEYS) for (const m of texts(helpScreen(k)).matchAll(/<\/([a-z ]+):\d+>/g)) named.add(m[1]);
ok(`all ${named.size} commands named in the help pages are real commands or subcommands`, [...named].every(n => real.has(n)) || (console.log([...named].filter(n => !real.has(n))), false));

console.log('no raw command text in the bot\'s messages (use cmd() so it is clickable)');
const names = [...commandBuilders.map(b => b.toJSON().name)];
const files = []; const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } }; walk(SRC.replace(/\/$/, ''));
// Allowed: the mention helper's own fallback, the website, command definitions (their descriptions are plain), and the literal command lines the Sting log shows with parameters.
const skip = new Set(['mentions.js', 'pages.js', 'definitions.js']);
const rawCode = new RegExp('\\\\?`/(' + names.join('|') + ')( [a-z]+)?[^`\\n]{0,60}?\\\\?`', 'g'), offenders = [];
for (const f of files) { if (skip.has(path.basename(f))) continue; fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (/^\s*\/\//.test(line)) return; for (const m of line.matchAll(rawCode)) if (!/ [a-z_]+:/.test(m[0])) offenders.push(`${path.relative(SRC, f)}:${i + 1} ${m[0]}`); }); }
ok('no source file writes a command as inline code any more' + (offenders.length ? '' : ''), offenders.length === 0 || (console.log(offenders.join('\n')), false));
console.log(`\n${pass} checks passed`);
