// OCR in scam matching (cropped or re-laid-out copies recognised by their words) and the copy of every match sent to the owner.
process.env.SCAM_FORWARD_INTERVAL_MS = '20'; // read when constants load, so the queue test does not wait seconds
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'), http = require('http'); const { Collection, EmbedBuilder } = require('discord.js'); const sharp = require('sharp');
const S = SRC + ''; const db = require(S + 'db'); const rows = { scam: [], hist: [], global: [] }; let nextId = 100;
db.pool.query = async (sql, p) => {
  if (/INSERT INTO scam_hashes/.test(sql)) { const r = { id: nextId++, hash: p[1], phash: p[2], thumb: p[3], width: p[4], height: p[5], label: p[6], added_by: p[7], added_at: p[8], ocr: p[9] }; rows.scam.push(r); return { rows: [r], rowCount: 1 }; }
  if (/INSERT INTO global_scam_hashes/.test(sql)) { const r = { id: nextId++, hash: p[0], phash: p[1], thumb: p[2], width: p[3], height: p[4], label: p[5], ocr: p[8] }; rows.global.push(r); return { rows: [r], rowCount: 1 }; }
  if (/UPDATE scam_hashes SET ocr/.test(sql)) { const r = rows.scam.find(x => x.id === p[1]); if (!r) return { rows: [], rowCount: 0 }; r.ocr = p[2]; return { rows: [r], rowCount: 1 }; }
  if (/INSERT INTO history/.test(sql)) rows.hist.push(p[2]);
  return { rows: [], rowCount: 0 };
};
const { client } = require(S + 'client'); client.user = { tag: 'Police#0001', id: 'bot' };
const store = require(S + 'scam/store'); const { runScam } = require(S + 'commands/scam'); require(S + 'scam/detect');
const T = require(S + 'scam/text'); const OCR = require(S + 'scam/ocr'); const REV = require(S + 'scam/review'); const C = require(S + 'constants'); const { computeSignature } = require(S + 'scam/hashing');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };
const wait = ms => new Promise(r => setTimeout(r, ms));

// A banner of text lines as a PNG: different backgrounds, sizes and layouts give images that look nothing alike but say the same words.
const render = (lines, { w = 900, h = 300, bg = '#1e1f22', fg = '#ffffff', size = 34, x = 40, y = 80, gap = 70 } = {}) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${bg}"/>${lines.map((t, i) => `<text x="${x}" y="${y + i * gap}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${size}" fill="${fg}">${t}</text>`).join('')}</svg>`)).png().toBuffer();
const SCAM = ['CONGRATULATIONS you have won 1000 USD', 'Claim your reward now at free-gift.example', 'Limited offer click the link below'];
const OTHER = ['Meeting notes for the weekly planning call', 'Please review the attached budget figures', 'Send your comments before Friday afternoon'];
const owner = { sent: [], failWith: null, gate: null, send: async function (p) { if (this.gate) await this.gate; if (this.failWith) throw this.failWith; this.sent.push(p); } };
client.users.fetch = async () => owner;
const fieldOf = (embed, n) => embed.toJSON().fields.find(f => f.name === n)?.value;

(async () => {
  console.log('text matching (pure)');
  const norm = T.normalizeText("Congratulations! You've WON $1,000 (USD)");
  ok('text is lower-cased, stripped to letters and digits, one-character leftovers dropped', norm === 'congratulations you ve won 000 usd');
  ok('short or generic text is never usable', !T.usableText('free nitro') && !T.usableText('ok thanks bye now') && !T.usableText('') && !T.usableText(null));
  const A = T.normalizeText(SCAM.join(' ')), B = T.normalizeText(OTHER.join(' '));
  ok('three lines of scam text are usable', T.usableText(A));
  const cropped = T.normalizeText('CONGRATULATIONS you have won 10C Claim your reward now at free-gift.exal Limited offer click the link below');
  ok('a cut-off copy with reading errors still matches the full text', T.textSimilarity(cropped, A)?.score >= 0.8 && T.textSimilarity(A, cropped)?.score >= 0.8);
  ok('unrelated text of the same size does not match', T.textSimilarity(A, B) === null);
  ok('two lines of the text still match', T.textSimilarity(T.normalizeText(SCAM.slice(0, 2).join(' ')), A)?.score >= 0.8);
  ok('one line of a longer text is not enough (it must be at least 40% of the longer text)', T.textSimilarity(T.normalizeText(SCAM[0] + ' now'), A) === null);
  const longUnrelated = T.normalizeText(OTHER.join(' ') + ' ' + OTHER.join(' ') + ' claim your reward now at free gift example ' + OTHER.join(' '));
  ok('a scam phrase buried in a long unrelated text does not match', T.textSimilarity(T.normalizeText('claim your reward now at free gift example'), longUnrelated) === null);
  const entries = [{ id: 1, ocr: B }, { id: 2, ocr: null }, { id: 3, ocr: A }];
  const hit = T.findTextMatch(cropped, entries);
  ok('the best entry is found, entries without text are skipped, and its pieces are cached', hit.entry.id === 3 && hit.score >= 0.8 && entries[2]._tri instanceof Set && T.findTextMatch(T.normalizeText('too short'), entries) === null && T.findTextMatch(cropped, [{ id: 9, ocr: null }]) === null);

  console.log('describing what was read');
  const dr = T.describeRead;
  ok('usable text: the words as written, in a code block, with count and confidence', /^Read 6 words \(91% sure\)\. They are stored, so a cropped copy[^]*:\n```\nClaim your reward now\n```$/.test(dr({ raw: 'Claim your reward now', norm: 'claim your reward now x y'.replace(' x y', ' at free'), confidence: 91, usable: true })));
  ok('unclear text says how unsure the reading is and what it needs', /not clear enough \(20% sure, it needs 45%\)/.test(dr({ raw: 'a b c d e f g h i j k l m n o p q r s t u v w x y z a b c d e f', norm: 'ab', confidence: 20, usable: false })));
  ok('text that could change the formatting or ping cannot: backticks are replaced, so there is exactly one code block', (() => { const t = dr({ raw: 'Hi @everyone ``` **bold** `x` [link](http://e.x)', norm: 'hi everyone bold link http e x', confidence: 90, usable: false }); return (t.match(/```/g) ?? []).length === 2 && !/``` /.test(t.split('\n')[1] ?? ''); })());
  ok('a long text is cut so the whole field stays within Discord\'s 1024 characters', dr({ raw: 'word '.repeat(2000), norm: 'word '.repeat(100).trim(), confidence: 95, usable: true }).length <= 1024 && /\.\.\.\n```$/.test(dr({ raw: 'word '.repeat(2000), norm: 'word '.repeat(100).trim(), confidence: 95, usable: true })));
  ok('nothing seen, too small, switched off and "did not run" each have their own plain sentence', /No text was found/.test(dr({ raw: '', usable: false })) && /too small/.test(dr({ tooSmall: true, raw: '' })) && /switched off for this server/.test(dr(null, { off: true })) && /switched off for the whole bot/.test(dr(null)));
  ok('a failed reading says why, and how to give a slow host more time', /^Text reading failed: reading the image timed out after 30 s\. Only the picture is matched\..*SCAM_OCR_REGISTER_TIMEOUT_MS/.test(dr({ error: 'reading the image timed out after 30 s', raw: '', usable: false })));

  console.log('reading text from images (real OCR)');
  const imgs = { orig: await render(SCAM), other: await render(OTHER), plain: await sharp({ create: { width: 400, height: 300, channels: 3, background: '#3b82f6' } }).png().toBuffer(), tiny: await render(['hi'], { w: 80, h: 50, size: 12, y: 30 }) };
  imgs.rerender = await render(SCAM, { w: 760, h: 380, bg: '#f4f1de', fg: '#222222', size: 27, x: 25, y: 70, gap: 90 });
  imgs.twolines = await render(SCAM.slice(0, 2), { w: 800, h: 260, bg: '#0b3d2e', fg: '#e8ffe8', size: 36, x: 30, y: 90, gap: 80 });
  imgs.oneline = await render(SCAM.slice(2), { w: 700, h: 160, bg: '#111', size: 34, x: 20, y: 90 });
  const textA = await OCR.registerText(imgs.orig);
  ok('the words of a scam banner are read', /congratulations/.test(textA) && /claim your reward/.test(textA) && T.usableText(textA));
  ok('an image with no text, and one too small to hold any, give null', (await OCR.registerText(imgs.plain)) === null && (await OCR.registerText(imgs.tiny)) === null);
  const textRe = await OCR.registerText(imgs.rerender);
  ok('a re-laid-out copy (other colours, size and layout) is read as the same words', T.textSimilarity(textRe, textA)?.score >= 0.8);
  ok('and an unrelated text image is not mistaken for it', T.textSimilarity(await OCR.registerText(imgs.other), textA) === null);
  let t0 = Date.now(); const first = await OCR.extractText(imgs.orig, 'k1'); const t1 = Date.now(); const again = await OCR.extractText(imgs.orig, 'k1');
  ok('a repeated image (same key) is read once', first === again && Date.now() - t1 < 20 && OCR._cache.has('k1'));
  const burst = await Promise.all(Array.from({ length: 10 }, () => OCR.extractText(imgs.plain)));
  ok('a flood of images skips OCR beyond the queue limit instead of waiting, and never throws', burst.filter(x => x === null).length === 10 - C.SCAM_OCR_QUEUE_MAX && burst.filter(x => x === '').length === C.SCAM_OCR_QUEUE_MAX);
  ok('registering waits its turn instead of being skipped', (await Promise.all(Array.from({ length: 8 }, () => OCR.registerText(imgs.plain)))).length === 8);
  ok('corrupt data is a null result, not an exception', (await OCR.extractText(Buffer.from('not an image'), 'bad')) === null);

  console.log('reading is cheap enough for a slow host');
  const shotWhite = await render(SCAM, { w: 1920, h: 1080, bg: '#ffffff', fg: '#000000', size: 18, x: 30, y: 50, gap: 30 });
  const meta = async b => sharp(b).metadata();
  const prepShot = await meta(await OCR.prepare(shotWhite));
  ok('a screenshot of a few lines on a big white page is cut down to the text, so the engine reads a strip instead of a full page', prepShot.height < 300 && prepShot.width >= 600 && prepShot.width <= 900 && prepShot.width * prepShot.height < 1920 * 1080 / 5);
  const small = await meta(await OCR.prepare(await render(['Hi there friend'], { w: 300, h: 100, size: 26, x: 10, y: 55 })));
  ok('a small image is enlarged (at most three times) so small text is readable', small.width > 600 && small.width <= 900);
  const dark = await meta(await OCR.prepare(imgs.orig));
  ok('a dark banner keeps its size (up to 1600 wide)', dark.width >= 800 && dark.width <= 1700);
  ok('an image of one flat colour (nothing to cut) is still prepared, and one too small to hold text gives nothing', (await OCR.prepare(imgs.plain)) !== null && (await OCR.prepare(imgs.tiny)) === null);
  ok('a thin strip of text (600 by 60) is read; a sliver 20 pixels tall is not', (await OCR.prepare(await render(['Claim your reward now'], { w: 600, h: 60, size: 26, x: 10, y: 40 }))) !== null && (await OCR.prepare(await render(['x'], { w: 600, h: 20, size: 10, x: 10, y: 14 }))) === null);
  const dShot = await OCR.readDetails(shotWhite);
  ok('the Notepad-style screenshot (small black text on a big white page) is read, all three lines', dShot.usable && /congratulations/i.test(dShot.raw) && /claim your reward/i.test(dShot.raw) && /click the link below/i.test(dShot.raw));
  ok('the default limits suit a host with a tiny CPU: 30 s per incoming image, 3 minutes to register one, 4 minutes for the first start', C.SCAM_OCR_TIMEOUT_MS === 30000 && C.SCAM_OCR_REGISTER_TIMEOUT_MS === 180000 && C.SCAM_OCR_WARMUP_MS === 240000);

  console.log('a slow engine');
  await OCR.stopWorker(); const real = { ...OCR.settings }; let created = 0, terminated = 0, reads = 0;
  const fake = ({ createMs = 0, firstMs = 0, readMs = 0, text = 'claim your reward now at the free gift page today' } = {}) => async () => { created++; await wait(createMs); let first = true;
    return { setParameters: async () => {}, terminate: async () => { terminated++; }, recognize: async () => { reads++; await wait(first ? firstMs : readMs); first = false; return { data: { text, confidence: 90 } }; } }; };
  Object.assign(OCR.settings, { timeoutMs: 150, registerTimeoutMs: 600, warmupMs: 2000, createWorker: fake({ createMs: 400, firstMs: 400, readMs: 50 }) });
  let t = Date.now(); const slowStart = await OCR.extractText(imgs.orig, 'slow1');
  ok('the engine\'s slow start (800 ms here) does not count against the image\'s 150 ms limit, so the image is read', typeof slowStart === 'string' && slowStart.length > 10 && Date.now() - t >= 800 && created === 1);
  t = Date.now(); await OCR.extractText(imgs.orig, 'slow2'); ok('and the engine is started once, then reused', created === 1 && Date.now() - t < 400);
  await OCR.stopWorker(); created = 0; terminated = 0; OCR.settings.createWorker = fake({ readMs: 400 });
  const tooSlow = await OCR.extractText(imgs.orig, 'slow3');
  ok('an image that takes longer than its limit gives null (hash matching carries on) and the engine is thrown away', tooSlow === null && terminated === 1);
  OCR.settings.createWorker = fake({ readMs: 10 }); const after = await OCR.extractText(imgs.orig, 'slow4');
  ok('the next image gets a fresh engine and is read', typeof after === 'string' && after.length > 10 && created === 2);
  await OCR.stopWorker(); OCR.settings.createWorker = fake({ readMs: 300 });
  const reg = await OCR.readDetails(imgs.orig); const inc = await OCR.extractText(imgs.orig, 'slow5');
  ok('registering an image has its own longer limit: the same 300 ms read succeeds there and times out for an incoming image', reg.usable && inc === null);
  await OCR.stopWorker(); OCR.settings.createWorker = fake({ readMs: 900 }); const failedReg = await OCR.readDetails(imgs.orig);
  ok('a registration that really is too slow reports the reason instead of silently doing nothing', /reading the image timed out after \d+ s/.test(failedReg.error) && !failedReg.usable);
  await OCR.stopWorker(); OCR.settings.warmupMs = 100; OCR.settings.createWorker = fake({ firstMs: 500 }); const failedStart = await OCR.readDetails(imgs.orig);
  ok('an engine that cannot even start in time is reported as such', /starting the text engine timed out/.test(failedStart.error));
  OCR.settings.warmupMs = 2000; OCR.settings.createWorker = fake({}); const retry = await OCR.readDetails(imgs.orig);
  ok('and a later attempt starts it again (a failed start is not remembered)', retry.usable);
  OCR.settings.createWorker = async () => { throw new Error('cannot load language data'); }; await OCR.stopWorker(); const noEngine = await OCR.readDetails(imgs.orig);
  ok('an engine that cannot be created at all is reported with the reason', /cannot load language data/.test(noEngine.error) && /^Text reading failed: cannot load language data/.test(T.describeRead(noEngine)));
  await OCR.stopWorker(); Object.assign(OCR.settings, real); OCR.settings.createWorker = null; await OCR.stopWorker();

  console.log('registering and detecting');
  const imgMap = { ...imgs, a: imgs.orig }; const srv = http.createServer((q, s) => { const k = q.url.slice(1).split('.')[0]; s.writeHead(200); s.end(imgMap[k]); }).listen(0); await new Promise(r => srv.on('listening', r)); const url = k => `http://127.0.0.1:${srv.address().port}/${k}.png`;
  const E = (c, t) => new EmbedBuilder().setColor(c).setTitle(t);
  const guildStub = { id: 'g1', channels: { cache: new Map() }, roles: { everyone: { permissions: { has: () => false } }, cache: new Map() } };
  const cmd = async (sub, { key, label, gid = 'g1', booleans = {} } = {}) => { let out; const interaction = { options: { getSubcommand: () => sub, getAttachment: () => ({ url: url(key), contentType: 'image/png', name: key + '.png' }), getString: () => label ?? null, getBoolean: n => booleans[n] ?? null, getInteger: () => null, data: [{ options: Object.entries(booleans).map(([name, value]) => ({ name, value })) }] }, deferReply: async () => {}, guild: { ...guildStub, id: gid }, user: { tag: 'mod#1', toString: () => '<@mod>' } };
    await runScam({ interaction, guildId: gid, E, reply: async o => { out = typeof o === 'string' ? { content: o } : o; } }); return out; };
  const title = o => o.embeds?.[0]?.toJSON().title;
  let r = await cmd('add', { key: 'a', label: 'Nitro scam' });
  const readField = fieldOf(r.embeds[0], 'Text read from the image');
  ok('/scam add stores the words with the entry', title(r) === 'Scam Image Registered' && /congratulations/.test(rows.scam[0].ocr));
  ok('and the page shows the text that was read, as written, in a code block, with the word count and confidence', /^Read \d+ words \(\d+% sure\)/.test(readField) && /```\n[^]*CONGRATULATIONS[^]*Claim your reward[^]*\n```$/.test(readField) && readField.length <= 1024);
  r = await cmd('add', { key: 'plain', label: 'plain blue' });
  ok('an image with no text registers too, and the page says that no text was found', title(r) === 'Scam Image Registered' && rows.scam[1].ocr === null && /No text was found in the image/.test(fieldOf(r.embeds[0], 'Text read from the image')));
  imgMap.few = await render(['Hello world'], { w: 500, h: 200 }); imgMap.tiny2 = imgs.tiny;
  r = await cmd('add', { key: 'few', label: 'few words' }); const few = fieldOf(r.embeds[0], 'Text read from the image');
  ok('an image with only a little text shows what was seen, and why it is not stored', rows.scam[2].ocr === null && /^Some text was seen but is not stored, because there is too little of it \(it needs at least 30 letters and digits in 5 words\)/.test(few) && /Hello world/.test(few));
  r = await cmd('add', { key: 'tiny2', label: 'tiny' }); ok('an image too small to hold text says so', /too small to read any text/.test(fieldOf(r.embeds[0], 'Text read from the image')));
  const sig = await computeSignature(imgs.orig); const legacyEntry = await store.addScamHash('g3', sig, 'old entry', 'x', null);
  r = await cmd('add', { key: 'a', label: 'again', gid: 'g3' });
  ok('re-adding an image whose entry has no text stores the text on the entry instead of refusing, and shows the text', title(r) === 'Text Added To Existing Entry' && /congratulations/.test(rows.scam.find(x => x.id === legacyEntry.id).ocr) && store.scamHashCache.get('g3')[0].ocr && /CONGRATULATIONS/.test(fieldOf(r.embeds[0], 'Text read from the image')));
  r = await cmd('add', { key: 'a', label: 'again', gid: 'g3' }); ok('a second time it is refused as already registered', /Already registered/.test(r.content));

  const sent = [], logCh = { id: 'log', send: async o => { sent.push(o); return { id: 'l' }; } }, chan = { id: 'chat', name: 'chat', send: async o => { sent.push(o); } };
  const me = { permissions: { has: () => true }, permissionsIn: () => ({ has: () => true }) };
  const guild = { id: 'g1', name: 'The Corner', members: { me, cache: new Map(), fetch: async () => null }, channels: { cache: new Map([['log', logCh]]) }, roles: { everyone: {}, cache: new Map() } };
  db.configCache.set('g1', { logChannelId: 'log' }); store.clearGlobalScamHashCache();
  const post = async key => { let del = 0; owner.sent.length = 0; const m = { id: 'm' + Math.floor(Math.random() * 1e9), guild, author: { id: 'u9', tag: 'x#1', bot: false, send: async () => {} }, channel: chan, content: '', attachments: new Collection([['a1', { id: 'att' + Math.floor(Math.random() * 1e9), url: url(key), name: key + '.png', contentType: 'image/png', size: 5000 }]]), reactions: { cache: new Map() }, delete: async () => { del++; } };
    sent.length = 0; rows.hist.length = 0; client.emit('messageCreate', m);
    // A caught image shows up quickly; for images that must NOT be caught there is no signal, so those wait the full time.
    for (let t = 0; t < 2500 && !del; t += 50) await wait(50);
    await wait(del ? 200 : 0); await REV.flush(); return { deleted: del, sent: sent.slice(), hist: rows.hist.slice(), dms: owner.sent.slice(), m }; };
  let res = await post('rerender');
  ok('a re-laid-out copy that looks nothing like the registered image is removed because its words match', res.deleted === 1 && res.hist[0]?.type === 'scam_remove');
  const logE = res.sent.find(s => s.embeds?.[0]?.toJSON().title?.startsWith('Scam Image Auto-Removed'))?.embeds[0];
  ok('the log says it was matched by text, with the overlap', fieldOf(logE, 'Match Type') === 'Text in the image (OCR)' && fieldOf(logE, 'Match Distance') === 'n/a (matched by text)' && /% of the shorter text/.test(fieldOf(logE, 'Verification')));
  ok('a review with the add-variant buttons is posted, describing the text match', res.sent.some(s => s.components?.length && /by the text in the image/.test(s.embeds[0].toJSON().description) && /% of the text matches/.test(fieldOf(s.embeds[0], 'Similarity'))));
  ok('exactly one copy went to the owner, with the image attached', res.dms.length === 1 && res.dms[0].files.length === 1 && res.dms[0].files[0].name === `scam-${res.m.id}.png` && Buffer.compare(res.dms[0].files[0].attachment, imgs.rerender) === 0);
  const dm = res.dms[0].embeds[0];
  ok('the owner copy says where it came from, what it matched, how, and what was done', /Scam image matched/.test(dm.toJSON().title) && fieldOf(dm, 'Server') === 'The Corner (g1)' && fieldOf(dm, 'Channel') === '#chat (chat)' && fieldOf(dm, 'User') === 'x#1 (u9)' && /Nitro scam \(server entry 100\)/.test(fieldOf(dm, 'Matched')) && /Text in the image \(OCR\), \d+% of the words match/.test(fieldOf(dm, 'How')) && fieldOf(dm, 'Action') === 'Message deleted' && dm.toJSON().image.url === `attachment://scam-${res.m.id}.png` && dm.toJSON().footer.text === `Message ${res.m.id}`);
  ok('the owner is not pinged and the DM carries no mentions', JSON.stringify(res.dms[0].allowedMentions) === JSON.stringify({ parse: [] }));
  res = await post('twolines'); ok('two of the three lines (in other colours and layout) are enough', res.deleted === 1 && /Text in the image/.test(fieldOf(res.dms[0].embeds[0], 'How')));
  res = await post('oneline'); ok('one line alone is not enough, so nothing is removed and nothing is forwarded', res.deleted === 0 && res.dms.length === 0 && res.hist.length === 0);
  res = await post('other'); ok('an unrelated text image is left alone', res.deleted === 0 && res.dms.length === 0 && res.sent.length === 0);
  res = await post('a'); ok('an exact repost is matched by its hash, and the owner copy says so', res.deleted === 1 && fieldOf(res.dms[0].embeds[0], 'How') === 'Full image, identical hash' && res.dms.length === 1);
  r = await cmd('config', { booleans: { ocr: false } });
  ok('/scam config shows text matching as off', /Off/.test(fieldOf(r.embeds[0], 'Text matching (OCR)')));
  res = await post('rerender'); ok('with text matching off for the server the re-laid-out copy is not caught (hash matching only)', res.deleted === 0 && res.dms.length === 0);
  r = await cmd('config', { booleans: { ocr: true } }); res = await post('rerender'); ok('and caught again when it is switched on', res.deleted === 1 && /^On/.test(fieldOf(r.embeds[0], 'Text matching (OCR)')));
  r = await cmd('config', { booleans: { ocr: false } }); imgMap.offimg = await render(['Another banner with several different words on it today'], { w: 700, h: 200 });
  r = await cmd('add', { key: 'offimg', label: 'off', gid: 'g1' }); ok('with text reading switched off for the server, the page says so and stores no text', /switched off for this server/.test(fieldOf(r.embeds[0], 'Text read from the image')) && rows.scam.at(-1).ocr === null);
  r = await cmd('config', { booleans: { ocr: true } });
  const plainRes = await post('plain'); ok('a registered image without text still matches by its picture', plainRes.deleted === 1 && /Full image/.test(fieldOf(plainRes.dms[0].embeds[0], 'How')));

  console.log('the add buttons on a review');
  const NM = require(S + 'component-handlers/scam'); const sigRe = await computeSignature(imgs.rerender);
  const press = async (kind, label) => { const out = { edits: [], replies: [] }; store.pendingNearMatches.set('pmx' + kind, { hash: 'h', sig: sigRe, label, attUrl: url('twolines'), dims: { w: 1, h: 1 } });
    const i = { customId: `nearmatch_add${kind}_pmx${kind}`, user: { id: C.OWNER_ID ?? '1193912522999336960', tag: 'owner#1', toString: () => '<@o>' }, guild: { id: 'g1', channels: { cache: new Map() }, roles: { everyone: {}, cache: new Map() } }, member: { permissions: { has: () => true }, roles: { cache: new Map() } },
      isStringSelectMenu: () => false, isButton: () => true, deferReply: async () => {}, editReply: async p => out.edits.push(p), reply: async p => out.replies.push(p) };
    await NM.handle(i); return out; };
  let btn = await press('server', 'Nitro scam'); ok('adding a variant from a review stores its text and the confirmation shows what was read', /Added to this server's scam list/.test(btn.edits[0]) && /Text read from the image/.test(btn.edits[0]) && /Claim your reward/i.test(btn.edits[0]) && /congratulations/.test(rows.scam.at(-1).ocr));
  btn = await press('global', 'Nitro scam'); ok('the same for the global list', /Added to \*\*global\*\* scam list/.test(btn.edits[0]) && /Text read from the image/.test(btn.edits[0]) && /CONGRATULATIONS/i.test(btn.edits[0]) && /congratulations/.test(rows.global.at(-1).ocr));

  console.log('the owner queue');
  const mk = (id, size = 1000, over = {}) => ({ message: { id, guild: { name: 'G', id: 'g' }, channel: { id: 'c', name: 'c' }, author: { id: 'u', tag: 'u#1' } }, att: { name: 'x.JPG', url: 'https://cdn/x.jpg' }, buffer: Buffer.alloc(size, 1), entry: { id: 1, label: 'L' }, isGlobal: !!over.isGlobal, via: 'full image', distance: 2, wasDeleted: true, timedOut: !!over.timedOut, timeoutDisplay: '5m' });
  owner.sent.length = 0; const t2 = Date.now(); REV.forwardToOwner(mk('q1')); REV.forwardToOwner(mk('q2')); REV.forwardToOwner(mk('q3', 1000, { isGlobal: true, timedOut: true })); await REV.flush();
  ok('matches go out in order, one at a time with a gap between them', owner.sent.map(p => p.embeds[0].toJSON().footer.text).join() === 'Message q1,Message q2,Message q3' && Date.now() - t2 >= 35);
  ok('a global match is labelled so, and a timeout is stated', /global list/.test(owner.sent[2].embeds[0].toJSON().title) && fieldOf(owner.sent[2].embeds[0], 'Matched').includes('global entry') && fieldOf(owner.sent[2].embeds[0], 'Action') === 'Message deleted, timed out 5m' && owner.sent[0].files[0].name === 'scam-q1.jpg');
  owner.sent.length = 0; REV.forwardToOwner(mk('big', 9 * 1024 * 1024)); await REV.flush();
  ok('an image over 8 MB is sent as a link instead of a file', owner.sent[0].files.length === 0 && fieldOf(owner.sent[0].embeds[0], 'Image') === 'https://cdn/x.jpg');
  owner.sent.length = 0; owner.gate = new Promise(res2 => { owner.release = res2; }); const errs = []; const oe = console.error; console.error = (...a) => errs.push(a.join(' '));
  for (let k = 0; k < 56; k++) REV.forwardToOwner(mk('f' + k, 10)); await wait(10); owner.gate = null; owner.release(); await REV.flush(); console.error = oe;
  ok('when matches pile up faster than they can be sent the queue is bounded, dropping the oldest waiting ones', owner.sent.length === 1 + C.SCAM_FORWARD_QUEUE_MAX && errs.filter(e => /queue full/.test(e)).length === 56 - 1 - C.SCAM_FORWARD_QUEUE_MAX && owner.sent[0].embeds[0].toJSON().footer.text === 'Message f0' && owner.sent.at(-1).embeds[0].toJSON().footer.text === 'Message f55');
  const bytes = 7 * 1024 * 1024; owner.gate = new Promise(res2 => { owner.release = res2; }); owner.sent.length = 0;
  for (let k = 0; k < 8; k++) REV.forwardToOwner(mk('b' + k, bytes)); await wait(10); owner.gate = null; owner.release(); await REV.flush();
  ok('image bytes held in the queue are capped (40 MB): the rest go as links', owner.sent.length === 8 && owner.sent.filter(p => p.files.length).length >= 5 && owner.sent.filter(p => p.files.length).length <= 6 && owner.sent.some(p => !p.files.length));
  owner.failWith = Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }); const errs2 = []; console.error = (...a) => errs2.push(a.join(' '));
  REV.forwardToOwner(mk('d1')); REV.forwardToOwner(mk('d2')); await REV.flush(); console.error = oe; owner.failWith = null;
  ok('closed DMs are reported once and never throw', errs2.filter(e => /DMs closed/.test(e)).length === 1);
  owner.failWith = new Error('boom'); console.error = (...a) => errs2.push(a.join(' ')); REV.forwardToOwner(mk('e1')); await REV.flush(); console.error = oe; owner.failWith = null; owner.sent.length = 0; REV.forwardToOwner(mk('ok1')); await REV.flush();
  ok('another failure does not stop later matches from being sent', owner.sent.length === 1);
  ok('bad input cannot throw', REV.forwardToOwner({}) === false);

  await OCR.stopWorker(); console.log(`\n${pass} checks passed`); srv.close(); process.exit(0);
})().catch(e => { console.error('FAIL:', e.stack?.split('\n').slice(0, 7).join('\n') ?? e); process.exit(1); });
