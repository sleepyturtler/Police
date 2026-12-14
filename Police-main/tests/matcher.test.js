const SRC = require('path').join(__dirname, '..', 'src') + '/'; // tests run against the code in ../src
const assert = require('assert');
const G = require('./helpers/images'); const sharp = require('sharp');
const H = require(SRC + 'scam/hashing');
const { compare, findMatch, imagesAlike, isLegacy } = require(SRC + 'scam/match');
const C = require(SRC + 'constants');
const entryOf = (s, legacy) => legacy ? { id: 1, hash: s.dhash, phash: null, thumb: null, label: 'legacy' } : { id: 2, hash: s.dhash, phash: s.phash, thumb: s.thumb, width: s.width, height: s.height, flat: s.flat, label: 'full' };
let pass = 0; const ok = (name, cond) => { assert(cond, name); pass++; console.log('  ok  ' + name); };
(async () => {
  const a = await G.png(G.darkUI(1)), b = await G.png(G.darkUI(2));
  const sa = await H.computeSignature(a), sb = await H.computeSignature(b);
  const jpg = await H.computeSignature(await sharp(a).jpeg({ quality: 50 }).toBuffer());

  console.log('signature');
  ok('thumb is 32x32 greyscale', sa.thumb.length === 1024);
  ok('dhash/phash are 16 hex chars', /^[0-9a-f]{16}$/.test(sa.dhash) && /^[0-9a-f]{16}$/.test(sa.phash));
  ok('dhash identical to the old algorithm (legacy hashes stay valid)', sa.dhash === await H.dHash(a));
  ok('width/height recorded', sa.width === 800 && sa.height === 600);

  console.log('full entries');
  ok('same image matches itself', !!findMatch(sa, [entryOf(sa)], { threshold: 6 }));
  ok('jpeg re-encode matches', !!findMatch(jpg, [entryOf(sa)], { threshold: 6 }));
  ok('unrelated image does not match', !findMatch(sb, [entryOf(sa)], { threshold: 6 }));
  const wide = await H.computeSignature(await sharp(a).resize(800, 200, { fit: 'fill' }).png().toBuffer());
  ok('same picture squashed to a very different aspect ratio is rejected (full image)', !findMatch(wide, [entryOf(sa)], { threshold: 6 }));

  console.log('legacy entries (dHash only)');
  ok('legacy entry is detected as legacy', isLegacy(entryOf(sa, true)));
  const lm = findMatch(sa, [entryOf(sa, true)], { threshold: 6 });
  ok('identical image matches a legacy entry, flagged legacy', lm && lm.legacy === true && lm.distance === 0);
  ok('legacy distance is capped at SCAM_LEGACY_MAX_DISTANCE', !compare({ ...sa, dhash: (BigInt('0x' + sa.dhash) ^ 0x7Fn).toString(16).padStart(16, '0') }, entryOf(sa, true), { threshold: 20 }));
  ok('legacyMax override (used to decide in-place upgrades) is honoured', !!compare({ ...sa, dhash: (BigInt('0x' + sa.dhash) ^ 0x3n).toString(16).padStart(16, '0') }, entryOf(sa, true), { threshold: 6, legacyMax: 2 }) === true);
  ok('legacyMax 2 rejects a 3-bit difference', !compare({ ...sa, dhash: (BigInt('0x' + sa.dhash) ^ 0x7n).toString(16).padStart(16, '0') }, entryOf(sa, true), { threshold: 6, legacyMax: 2 }));

  console.log('flat (low detail) images');
  const flatBuf = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#202225' } }).png().toBuffer();
  const flat2 = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#2a2c30' } }).png().toBuffer();
  const sf = await H.computeSignature(flatBuf), sf2 = await H.computeSignature(flat2);
  ok('a solid colour image is flagged flat', sf.flat === true);
  ok('a dark UI screenshot is not flagged flat', sa.flat === false);
  ok('a flat image matches only itself, not a different flat shade', !!findMatch(sf, [entryOf(sf)], { threshold: 6 }) && !findMatch(sf2, [entryOf(sf)], { threshold: 6 }));
  ok('a flat incoming image barely matches a legacy hash (distance <= 1 only)', !compare({ ...sf, dhash: (BigInt('0x' + sf.dhash) ^ 0x3n).toString(16).padStart(16, '0') }, entryOf(sf, true), { threshold: 6 }));

  console.log('cross-channel image check');
  const cur = { dhash: sa.dhash, phash: sa.phash, flat: sa.flat };
  ok('identical image is alike', imagesAlike(cur, { dhash: sa.dhash, phash: sa.phash, flat: false }, 4));
  ok('jpeg copy is alike', imagesAlike(cur, { dhash: jpg.dhash, phash: jpg.phash, flat: false }, 8));
  ok('different image is not alike', !imagesAlike(cur, { dhash: sb.dhash, phash: sb.phash, flat: false }, 4));
  ok('two different flat shades are not alike', !imagesAlike({ dhash: sf.dhash, phash: sf.phash, flat: true, mean: sf.mean }, { dhash: sf2.dhash, phash: sf2.phash, flat: true, mean: sf2.mean }, 4));
  ok('the same flat shade is alike', imagesAlike({ dhash: sf.dhash, phash: sf.phash, flat: true, mean: sf.mean }, { dhash: sf.dhash, phash: sf.phash, flat: true, mean: sf.mean }, 4));

  console.log('constants');
  ok('defaults', C.SCAM_DEFAULT_THRESHOLD === 6 && C.SCAM_GLOBAL_THRESHOLD === 6 && C.CROSSPOST_DEFAULT_IMAGE_THRESHOLD === 4 && C.SCAM_MAX_THRESHOLD === 8);
  ok('sting window is 24h', C.STING_DELETE_WINDOW_MS === 86_400_000);

  console.log(`\n${pass} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
