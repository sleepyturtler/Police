// Does the whole bot load, and are the command definitions valid? (No Discord connection is made.)
const SRC = require('path').join(__dirname, '..', 'src') + '/';
process.env.PORT = '0'; // the web server inside the bot listens on a random free port
const assert = require('assert'), fs = require('fs'), path = require('path');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };

console.log('command definitions');
const { commandBuilders } = require(SRC + 'commands/definitions');
const defs = commandBuilders.map(c => c.toJSON()); // the builders validate names, descriptions and limits as they are built
const subs = defs.flatMap(d => (d.options || []).filter(o => o.type === 1));
ok('19 commands (/channel and /setup are new)', defs.length === 19);
ok('33 subcommands (/sting is just setup and view, /channel has clear, lock and unlock)', subs.length === 33);
ok('the expected commands exist', ['warning', 'config', 'escalation', 'sting', 'scam', 'spam', 'crosspost', 'messages', 'ban', 'timeout', 'kick', 'userinfo', 'note', 'mywarnings', 'help', 'invite', 'globalhashes'].every(n => defs.some(d => d.name === n)));
ok('command names are unique and lowercase', new Set(defs.map(d => d.name)).size === defs.length && defs.every(d => d.name === d.name.toLowerCase()));

console.log('modules');
const mods = ['events', 'scam/detect', 'spam/detect', 'honeypot/detect', 'interactions', 'commands/sting', 'commands/scam', 'commands/config', 'commands/warning', 'component-handlers', 'warnflow', 'panels', 'paths', 'reasons', 'sting-panel', 'announce', 'scam/ocr', 'scam/text', 'scam/review', 'channels', 'welcome', 'commands/channel', 'commands/setup', 'component-handlers/channel', 'component-handlers/welcome', 'component-handlers/sting', 'web/server'];
for (const m of mods) require(SRC + m);
ok(`all ${mods.length} main modules load without errors`, true);
const { client } = require(SRC + 'client');
ok('three message listeners: sting, scam and spam', client.listenerCount('messageCreate') === 3);
ok('one interaction listener', client.listenerCount('interactionCreate') === 1);
ok('the removed config handler is really gone', !fs.existsSync(SRC + 'component-handlers/config.js'));

console.log('imports');
const files = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : e.name.endsWith('.js') && files.push(p); } }; walk(SRC);
const broken = [];
for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\('(\.[^']+)'\)/g)) {
  const target = path.resolve(path.dirname(f), m[1]); if (![target, target + '.js', path.join(target, 'index.js'), target + '.json'].some(p => fs.existsSync(p) && fs.statSync(p).isFile())) broken.push(`${path.relative(SRC, f)} -> ${m[1]}`);
}
ok(`every relative require in ${files.length} source files resolves to a real file`, broken.length === 0 || (console.log(broken), false));
console.log(`\n${pass} checks passed`); process.exit(0);
