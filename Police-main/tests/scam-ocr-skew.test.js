// Tilted images: the text engine reads nothing from text tilted more than a few degrees (a photo rotated 12 degrees was read 0%),
// so an image is straightened before it is read. This covers the angle search (pure, fast) and reading real tilted photos.
const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert'), fs = require('fs'), path = require('path'); const sharp = require('sharp');
const OCR = require(SRC + 'scam/ocr'), T = require(SRC + 'scam/text');
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log('  ok  ' + n); };

// A page of text lines as a PNG.
const page = (lines, { w = 1000, h = 700, bg = '#1e1f22', fg = '#ffffff', size = 30, x = 40, y = 80, gap = 60 } = {}) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${bg}"/>${lines.map((t, i) => `<text x="${x}" y="${y + i * gap}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${size}" fill="${fg}">${t}</text>`).join('')}</svg>`)).png().toBuffer();
const LINES = ['CONGRATULATIONS you have won 1000 USD', 'Claim your reward now at free-gift.example', 'Limited offer click the link below', 'Register today and withdraw the bonus', 'This post will be deleted in one hour', 'Only the fastest will find out about it', 'The promotion will last for several days', 'Enter the special promo code to start'];
const tilt = (buf, deg, bg) => sharp(buf).rotate(deg, { background: bg }).png().toBuffer(); // positive is clockwise

(async () => {
  console.log('finding the tilt of an image');
  const dark = await page(LINES), light = await page(LINES, { bg: '#ffffff', fg: '#111111' });
  const est = b => OCR.estimateSkew(b, {});
  ok('straight text, light or dark, is left alone (angle 0)', (await est(dark)) === 0 && (await est(light)) === 0);
  for (const deg of [-25, -12, -5, 8, 15, 30]) {
    const d = await est(await tilt(dark, deg, '#1e1f22')), l = await est(await tilt(light, deg, '#ffffff'));
    ok(`text tilted ${deg} degrees is found: the angle to turn back by is ${-deg} (dark page ${d}, light page ${l})`, Math.abs(d + deg) <= 1 && Math.abs(l + deg) <= 1);
  }
  ok('a tilt below 2 degrees is left alone (the engine copes with it, and a straight image must stay untouched)', (await est(await tilt(dark, 1, '#1e1f22'))) === 0);
  const flat = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#3b82f6' } }).png().toBuffer();
  ok('an image of one flat colour has no rows of text, so nothing is turned', (await est(flat)) === 0);
  const noiseOf = seed0 => { const n = Buffer.alloc(300 * 300 * 3); let seed = seed0; for (let i = 0; i < n.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; n[i] = seed >> 16 & 255; } return sharp(n, { raw: { width: 300, height: 300, channels: 3 } }).png().toBuffer(); };
  ok('noise or a picture with no rows of text is not turned', (await est(await noiseOf(7))) === 0 && (await est(await noiseOf(99))) === 0);
  // Straight images with realistic layouts must stay untouched: a two-tone page (white sidebar, dark content) and a screen of cards.
  const twoTone = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700"><rect width="1000" height="700" fill="#14161c"/><rect width="260" height="700" fill="#ffffff"/>${LINES.map((t, i) => `<text x="${i % 2 ? 300 : 20}" y="${70 + i * 70}" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" fill="${i % 2 ? '#ffffff' : '#111111'}">${t.slice(0, i % 2 ? 36 : 12)}</text>`).join('')}</svg>`)).png().toBuffer();
  const cards = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700"><rect width="1000" height="700" fill="#0b1b6b"/>${[0, 1, 2].map(i => `<rect x="${60 + i * 300}" y="80" width="260" height="${300 + i * 80}" rx="20" fill="#1d2f9a"/><text x="${80 + i * 300}" y="130" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" fill="#ffffff">${LINES[i].slice(0, 14)}</text><text x="${80 + i * 300}" y="180" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#cfd8ff">${LINES[i + 3].slice(0, 18)}</text>`).join('')}</svg>`)).png().toBuffer();
  ok('straight images with a two-tone layout or a screen of cards are left alone', (await est(twoTone)) === 0 && (await est(cards)) === 0);
  for (const name of ['post', 'bonus', 'withdraw']) ok(`the "${name}" photo, taken nearly straight, is left alone`, (await est(fs.readFileSync(path.join(__dirname, 'fixtures', `angled-${name}.jpg`)))) === 0);
  ok('a corrupt input is an error from the search itself, which prepare() turns into "read it as it is" (the reader then reports the bad image)', await est(Buffer.from('not an image')).then(() => false, () => true));

  console.log('straightening inside prepare');
  const straightPrep = await sharp(await OCR.prepare(dark)).metadata(), tiltedPrep = await sharp(await OCR.prepare(await tilt(dark, 15, '#1e1f22'))).metadata();
  ok('a tilted image is straightened and cut to its text like a straight one (about the same size, not a bigger tilted frame)', Math.abs(tiltedPrep.width - straightPrep.width) / straightPrep.width < 0.2 && Math.abs(tiltedPrep.height - straightPrep.height) / straightPrep.height < 0.25);

  console.log('reading tilted images (real OCR)');
  const textStraight = await OCR.registerText(await page(LINES.slice(0, 3), { w: 900, h: 300, size: 34, y: 80, gap: 70 }));
  const banner = await page(LINES.slice(0, 3), { w: 900, h: 300, size: 34, y: 80, gap: 70 });
  for (const deg of [-18, 10, 25]) {
    const read = await OCR.extractText(await tilt(banner, deg, '#1e1f22'));
    ok(`a banner tilted ${deg} degrees is read, and matches the straight one by its words`, T.usableText(read) && T.textSimilarity(read, textStraight)?.score >= 0.8);
  }

  // What is visible in three phone photos of a screen (a fake "MrBeast casino" scam flow). Each fixture is read straight and
  // then tilted by known angles, and must match this text the way a clean copy registered earlier would.
  const FIX = {
    post: 'I am pleased to announce the launch of my own cryptocurrency casino linked to our recent launch of the Vyro project! To celebrate this big event, I am giving away $2,500 to everyone who registers, and you can withdraw the bonus immediately. How to claim your reward: 1. Go to lacewin.com 2. Enter the special promo code: BONUS 3. Receive your $2,500 bonus - play or withdraw. This post will be deleted an hour after publication, so only the fastest will find out about the bonus! The promotion will last for several days, so don\'t miss your chance! I will also launch new rates on Vyro with Lacewin advertising, so stay tuned for the news!',
    bonus: 'BONUSES honestly6239 Profile Deposit Withdraw Bonuses Verification Settings Transactions Have a Question? Write us and our support team will help you Support Activate Code for Bonus Enter the promo code and receive an exclusive from us and our partners. Offer is limited. BONUS Activate Rakeback Bets placed in 24 hours $0.00 Your rakeback 0.1% Available to receive $0.00 Claim Active Bonuses $2500 Special Promo Congratulations! You have been one of the lucky ones who in our promotion in honor of users. Your prize has been successfully credited to your you can play on it or withdraw in any comfortable way.',
    withdraw: 'WITHDRAW honestly6239 Profile Deposit Withdraw Bonuses Verification Settings Transactions 1. Select a Withdraw Method CRYPTO BANK CARD VISA 2. Select Crypto to Withdraw Tether USDT 3. Select Network ERC20 BEP20 TRC20 Withdrawal Success! Your Withdrawal of $2700.00 Was Successful! The money will be transferred to your specified wallet. Continue Have a Question? Write us and our support team will help you Support',
  };
  for (const [name, said] of Object.entries(FIX)) {
    const photo = fs.readFileSync(path.join(__dirname, 'fixtures', `angled-${name}.jpg`)), registered = [{ id: 1, ocr: T.normalizeText(said) }];
    const hit = async (b, what) => { const read = await OCR.extractText(b); const m = read && T.findTextMatch(read, registered); ok(`the "${name}" photo ${what} matches its words`, !!m); };
    await hit(photo, 'as taken');
    for (const deg of [-20, 12, 30]) await hit(await sharp(photo).rotate(deg, { background: '#000' }).jpeg({ quality: 80 }).toBuffer(), `turned ${deg} degrees`);
  }
  await OCR.stopWorker();
  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
