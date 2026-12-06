const SRC = require('path').join(__dirname, '..', '..', 'src') + '/';
const G = require('../helpers/images'); const { darkUI, lightUI, png } = G;
const NEW = require(SRC + 'scam/hashing');
const { findMatch } = require(SRC + 'scam/match');
const C = require(SRC + 'constants');
(async () => {
  const reg = [];
  for (let i = 1; i <= 40; i++) { const s = await NEW.computeSignature(await png(darkUI(i))); reg.push({ id: i, hash: s.dhash, phash: s.phash, thumb: s.thumb, width: s.width, height: s.height, flat: s.flat, label: 'x' }); }
  let fp = 0, fpFull = 0, n = 0, tSig = 0, tCrop = 0, flat = 0;
  const N = 700;
  for (let i = 0; i < N; i++) {
    const buf = await png(i % 5 === 4 ? lightUI(20000 + i) : darkUI(50000 + i));
    let t = Date.now(); const sig = await NEW.computeSignature(buf); tSig += Date.now() - t; if (sig.flat) flat++;
    let hit = findMatch(sig, reg, { threshold: C.SCAM_DEFAULT_THRESHOLD }); if (hit) fpFull++;
    if (!hit && !sig.flat) { t = Date.now(); const crops = await NEW.generateCropSignatures(buf); tCrop += Date.now() - t; for (const c of crops) if (findMatch(c, reg, { threshold: C.SCAM_DEFAULT_THRESHOLD, crop: true })) { hit = true; break; } }
    if (hit) fp++; n++;
  }
  console.log(`negatives: ${n}, registered: ${reg.length}`);
  console.log(`false positives: ${fp} (full-image ${fpFull})   flat images skipped: ${flat}`);
  console.log(`avg signature ${(tSig / n).toFixed(1)} ms, avg crop pass ${(tCrop / n).toFixed(1)} ms (800x600 PNG)`);
  const m = process.memoryUsage(); console.log(`rss ${(m.rss/1048576)|0} MB`);
  if (fp) { console.error(`FAIL: ${fp} false positives`); process.exit(1); }
  process.exit(0);
})();
