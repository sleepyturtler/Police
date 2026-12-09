// The /stats endpoint behind the server-count badge.
process.env.PORT = '0';
const assert = require('assert'), http = require('http');
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const { client } = require(SRC + 'client'); const { server, stats } = require(SRC + 'web/server');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const get = (path, method = 'GET') => new Promise((res, rej) => { const r = http.request({ port: server.address().port, path, method, host: '127.0.0.1' }, resp => { let b = ''; resp.on('data', d => { b += d; }); resp.on('end', () => res({ status: resp.statusCode, headers: resp.headers, body: b })); }); r.on('error', rej); r.end(); });
(async () => {
  if (!server.listening) await new Promise(r => server.once('listening', r));
  console.log('before the bot has ever connected');
  client.isReady = () => false; let r = await get('/stats');
  ok('there is no count yet: 503 with servers null, still valid JSON', r.status === 503 && JSON.parse(r.body).servers === null && JSON.parse(r.body).online === false && /application\/json/.test(r.headers['content-type']));
  console.log('connected');
  client.isReady = () => true; client.guilds.cache.clear(); for (let i = 0; i < 87; i++) client.guilds.cache.set(String(i), { id: String(i) });
  r = await get('/stats'); const j = JSON.parse(r.body);
  ok('/stats answers 200 with the server count, as the badge reads it ($.servers)', r.status === 200 && j.servers === 87 && j.online === true && typeof j.servers === 'number');
  ok('it is JSON, cacheable for a few minutes and readable from any site', /application\/json/.test(r.headers['content-type']) && /max-age=300/.test(r.headers['cache-control']) && r.headers['access-control-allow-origin'] === '*');
  r = await get('//stats'); ok('the badge\'s address (//stats, a double slash) works', r.status === 200 && JSON.parse(r.body).servers === 87);
  r = await get('/stats?cache=1&v=2'); ok('a query string is ignored', r.status === 200 && JSON.parse(r.body).servers === 87);
  r = await get('/stats', 'HEAD'); ok('HEAD answers too, with no body', r.status === 200 && r.body === '');
  client.guilds.cache.set('x', { id: 'x' }); r = await get('/stats'); ok('the count follows the bot as it joins servers', JSON.parse(r.body).servers === 88);
  console.log('while it reconnects');
  client.isReady = () => false; r = await get('/stats'); ok('the last count is still served, marked offline (so the badge does not break)', r.status === 200 && JSON.parse(r.body).servers === 88 && JSON.parse(r.body).online === false);
  ok('stats() gives the same answer', stats().servers === 88 && stats().online === false);
  console.log('the rest of the site is untouched');
  r = await get('/health'); ok('the health check', r.status === 200 && r.body === 'Police bot is running!');
  r = await get('//terms'); ok('other pages also accept repeated slashes', r.status === 200 && /html/.test(r.headers['content-type']));
  r = await get('/'); ok('the landing page still loads', r.status === 200 && /html/.test(r.headers['content-type']));
  r = await get('/nope'); ok('unknown addresses are still 404', r.status === 404);
  r = await get('/stats/extra'); ok('and /stats/extra is not /stats', r.status === 404);
  console.log(`\n${pass} checks passed`); server.close(); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
