const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
process.env.PORT = '38124'; delete process.env.RENDER_EXTERNAL_URL;
const assert = require('assert'), http = require('http'), net = require('net'); const S = SRC + '';
const { client } = require(S + 'client'); let ready = true; client.isReady = () => ready; client.user = { id: '999888777666555444' };
const gs = n => { client.guilds.cache.clear(); for (let i = 0; i < n; i++) client.guilds.cache.set('g' + i, {}); }; gs(85);
const P = require(S + 'web/pages'); const C = require(S + 'constants'); require(S + 'web/server');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const base = { online: true, serverCount: 85, inviteUrl: 'https://discord.com/oauth2/authorize?client_id=1&permissions=2&scope=bot', supportUrl: C.SUPPORT_SERVER_URL, contactEmail: null, githubUrl: C.GITHUB_URL, topggUrl: null, baseUrl: 'https://police.example.com' };
const get = (path, { method = 'GET', headers = {} } = {}) => new Promise((res, rej) => { const r = http.request({ host: 'localhost', port: 38124, path, method, headers }, x => { const ch = []; x.on('data', d => ch.push(d)); x.on('end', () => res({ status: x.statusCode, headers: x.headers, body: Buffer.concat(ch) })); }); r.on('error', rej); r.end(); });
const text = r => r.body.toString('utf8');

// every opened tag must be closed in order (void tags excepted)
function balanced(html) { const VOID = new Set(['meta', 'link', 'img', 'br', 'hr', 'input']); const stack = []; const body = html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<!DOCTYPE[^>]*>/i, '');
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g)) { const [, close, tag, self] = m, t = tag.toLowerCase(); if (VOID.has(t) || self) continue; if (!close) stack.push(t); else { if (stack.pop() !== t) return `unexpected </${t}>`; } } return stack.length ? `unclosed <${stack.at(-1)}>` : null; }
const links = html => [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map(m => m[1]);
const allowed = u => u.startsWith('/') || u.startsWith('#') || u.startsWith('mailto:') || /^https:\/\/(discord\.com|discord\.gg|github\.com)\//.test(u);

(async () => {
  console.log('the pages');
  const pages = { landing: P.buildLanding(base), terms: P.buildTerms(base), privacy: P.buildPrivacy(base) };
  for (const [n, h] of Object.entries(pages)) ok(`${n}: well-formed HTML (every tag closed in order)`, balanced(h) === null);
  ok('no em dashes anywhere in the three pages', !/\u2014/.test(Object.values(pages).join('')));
  ok('every link and image is on this site, mailto, or an allowed host (no third-party requests)', Object.values(pages).every(h => links(h).every(allowed)));
  ok('no scripts, no external stylesheets, no web fonts', Object.values(pages).every(h => !/<script|rel="stylesheet"|@import|fonts\.googleapis/i.test(h)));
  ok('each page has its own title and the dark blue theme color', /<title>Police \| Discord moderation bot<\/title>/.test(pages.landing) && /<title>Terms of Service \| Police<\/title>/.test(pages.terms) && /<title>Privacy Policy \| Police<\/title>/.test(pages.privacy) && /theme-color" content="#1E40AF"/.test(pages.landing));
  ok('header and footer are on every page, with Terms, Privacy, GitHub and Support', Object.values(pages).every(h => /<header>/.test(h) && /<footer>/.test(h) && h.includes('href="/terms"') && h.includes('href="/privacy"') && h.includes(C.GITHUB_URL) && h.includes(C.SUPPORT_SERVER_URL) && /not affiliated with/.test(h)));
  ok('the landing page is light and dark aware', /prefers-color-scheme:dark/.test(pages.landing));

  console.log('the server count');
  const count = (c, extra = {}) => P.buildLanding({ ...base, ...c, ...extra });
  ok('85 servers', /Online<\/span> &nbsp;&middot;&nbsp; In <strong>85<\/strong> servers/.test(count({ serverCount: 85 })));
  ok('exactly 1 server is singular', /In <strong>1<\/strong> server</.test(count({ serverCount: 1 })) && !/1<\/strong> servers/.test(count({ serverCount: 1 })));
  ok('thousands are separated: 1,234', /In <strong>1,234<\/strong> servers/.test(count({ serverCount: 1234 })));
  for (const bad of [0, null, undefined, NaN, 'abc', -3, 2.5]) ok(`no count shown when it is ${String(bad)} (just "Online")`, !/In <strong>/.test(count({ serverCount: bad })) && /Online/.test(count({ serverCount: bad })));
  ok('offline: the notice replaces the status and no count is shown even if one is known', (() => { const h = count({ online: false, serverCount: 85 }); return /currently offline/.test(h) && !/<strong>85/.test(h) && !/Status:/.test(h); })());

  console.log('invite, top.gg, contact');
  ok('the invite link appears exactly twice (header and hero), as given', count({}).split(P.esc(base.inviteUrl)).length - 1 === 2);
  ok('with no invite URL (bot not connected yet) there are no Add buttons, and the page still renders', (() => { const h = count({ inviteUrl: null }); return !/Add to server|Add Police to your server<|button above/.test(h) && /invite button appears here/.test(h) && balanced(h) === null; })());
  ok('top.gg shows only when configured', !/top\.gg/.test(count({})) && /top\.gg/.test(count({ topggUrl: 'https://top.gg/bot/1' })) && /View on top\.gg/.test(count({ topggUrl: 'https://top.gg/bot/1' })));
  ok('legal pages show the support server as contact by default and an email when configured', (() => { const a = P.buildPrivacy(base), b = P.buildPrivacy({ ...base, contactEmail: 'legal@example.com' }); return !/mailto:/.test(a) && /mailto:legal@example\.com/.test(b); })());

  console.log('escaping');
  const evil = { ...base, supportUrl: 'https://x.test/"><script>alert(1)</script>', githubUrl: "https://x.test/'onmouseover='alert(1)", contactEmail: '"><img src=x onerror=alert(1)>@a.b', baseUrl: 'https://x.test/"><zzb>', inviteUrl: 'https://x.test/?a="><zzi>', topggUrl: 'https://x.test/"><zzu>' };
  const eh = [P.buildLanding(evil), P.buildTerms(evil), P.buildPrivacy(evil)].join('');
  ok('hostile values in every configurable field cannot inject markup or attributes', !/<script>alert|<img src=x|<zz[biu]>|onmouseover='alert|"><script/.test(eh) && /&lt;zzb&gt;|&quot;&gt;&lt;zzb/.test(eh));
  ok('escape() handles the five dangerous characters and null', P.esc(`<>&"'`) === '&lt;&gt;&amp;&quot;&#39;' && P.esc(null) === '' && P.esc(undefined) === '');

  console.log('what the legal pages promise');
  ok('the date is current and shown on both', /Last updated: November 28, 2026/.test(pages.terms) && /Last updated: November 28, 2026/.test(pages.privacy));
  ok('privacy: deletion on removal, scam thumbnail disclosure, sting, paths, no image storage', /we delete all data stored for that server/.test(pages.privacy) && /32 by 32 pixels/.test(pages.privacy) && /Sting Operation/.test(pages.privacy) && /warning path and level name/.test(pages.privacy) && /We do not keep the images themselves/.test(pages.privacy));
  ok('privacy: the DM sentence matches what the setting really controls', /Messages about timeouts, kicks and bans are always attempted/.test(pages.privacy) && /spam, cross-channel, scam and Sting Operation/.test(pages.privacy));
  ok('privacy: the log character limits match the code (200 and 300)', /up to 200 characters/.test(pages.privacy) && /up to 300 characters/.test(pages.privacy));
  ok('terms: sting, global scam list, permissions, no warranty', /Sting Operation/.test(pages.terms) && /Global scam image list/.test(pages.terms) && /Manage Channels/.test(pages.terms) && /No warranty/.test(pages.terms));
  ok('the landing page describes the current features and the new setup commands', ['Warning paths', 'Guided warnings', 'Sting Operation', 'Message cleanup', '/config settings', '/config warnings', '/warning give'].every(t => pages.landing.includes(t)) && !/\/config (set|view|access|logchannel|notifications)\b(?!tings)/.test(pages.landing.replace(/\/config settings/g, '')));
  ok('12 feature cards (a full grid of 3 columns)', (pages.landing.match(/class="card"/g) || []).length === 12);

  console.log('the real server');
  let r = await get('/'); ok('GET / is 200 HTML and shows the live count', r.status === 200 && /text\/html/.test(r.headers['content-type']) && /In <strong>85<\/strong> servers/.test(text(r)) && r.headers['cache-control'] === 'no-cache');
  gs(86); r = await get('/'); ok('the count is live: it follows the bot (86 now)', /In <strong>86<\/strong> servers/.test(text(r)));
  ready = false; r = await get('/'); ok('when the bot disconnects the page says offline and drops the count', /currently offline/.test(text(r)) && !/<strong>86/.test(text(r)) && r.status === 200); ready = true;
  r = await get('/?utm=x'); ok('a query string does not change the route', r.status === 200 && /Discord moderation bot/.test(text(r)));
  r = await get('/terms'); ok('GET /terms', r.status === 200 && /Terms of Service/.test(text(r)));
  r = await get('/privacy'); ok('GET /privacy', r.status === 200 && /Privacy Policy/.test(text(r)));
  r = await get('/health'); ok('GET /health is unchanged (the keep-alive pings it)', r.status === 200 && text(r) === 'Police bot is running!' && /text\/plain/.test(r.headers['content-type']));
  r = await get('/banner.jpg'); ok('GET /banner.jpg is a cached JPEG of a sensible size', r.status === 200 && r.headers['content-type'] === 'image/jpeg' && r.body[0] === 0xFF && r.body[1] === 0xD8 && r.body.length > 100_000 && r.body.length < 400_000 && /max-age=86400/.test(r.headers['cache-control']));
  r = await get('/icon.png'); ok('GET /icon.png is the badge logo as a PNG', r.status === 200 && r.headers['content-type'] === 'image/png' && r.body.slice(1, 4).toString() === 'PNG');
  const fav = await get('/favicon.ico'); ok('GET /favicon.ico works (browsers ask for it)', fav.status === 200 && fav.body.equals(r.body));
  r = await get('/nope'); ok('unknown paths are 404 text, not a page', r.status === 404 && /text\/plain/.test(r.headers['content-type']));
  r = await get('/banner.jpg/../../etc/passwd'); ok('path tricks do not reach files (only the fixed routes exist)', r.status === 404);
  r = await get('/', { method: 'HEAD' }); ok('HEAD returns headers and no body', r.status === 200 && r.body.length === 0 && /text\/html/.test(r.headers['content-type']));
  r = await get('/'); ok('the invite URL uses the bot\'s id and the real permission value', text(r).includes(`client_id=${client.user.id}&amp;permissions=${C.INVITE_PERMISSIONS}`));
  client.user = null; r = await get('/'); ok('before the bot has logged in there is no invite link (and nothing breaks)', r.status === 200 && !/Add Police to your server<|Add to server|button above/.test(text(r)) && /invite button appears here/.test(text(r))); client.user = { id: '999888777666555444' };

  console.log('link preview address');
  r = await get('/', { headers: { host: 'bot.example.com', 'x-forwarded-proto': 'https' } }); ok('built from the request: https behind a proxy', /og:image" content="https:\/\/bot\.example\.com\/banner\.jpg"/.test(text(r)));
  r = await get('/', { headers: { host: 'bot.example.com' } }); ok('plain http when no proxy header says otherwise', /og:image" content="http:\/\/bot\.example\.com\/banner\.jpg"/.test(text(r)));
  r = await get('/', { headers: { host: 'bad_host.example.com' } }); ok('a Host header that does not look like a host name is ignored (no og:image, nothing injected)', !/og:image/.test(text(r)) && r.status === 200);
  process.env.RENDER_EXTERNAL_URL = 'https://police-dc-bot-1.onrender.com/'; r = await get('/', { headers: { host: 'localhost' } });
  ok('on Render the configured address wins, without a trailing slash', /og:image" content="https:\/\/police-dc-bot-1\.onrender\.com\/banner\.jpg"/.test(text(r))); delete process.env.RENDER_EXTERNAL_URL;
  const raw = await new Promise(res => { const s = net.connect(38124, 'localhost', () => s.write('GET / HTTP/1.1\r\nHost: evil.com"><script>alert(1)</script>\r\nConnection: close\r\n\r\n')); let d = ''; s.on('data', x => d += x); s.on('close', () => res(d)); });
  ok('a hostile Host header never reaches the HTML', !/<script>alert/.test(raw));

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 4).join('\n')); process.exit(1); });
