// Synthetic Discord-style screenshots used by the matcher, scam-flow and stress tests. Seeded, so every run is identical.
const sharp = require('sharp');

// seeded PRNG
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const W = 800, H = 600;
function canvas(bg) { const b = Buffer.alloc(W * H * 3); for (let i = 0; i < W * H; i++) { b[i*3]=bg[0]; b[i*3+1]=bg[1]; b[i*3+2]=bg[2]; } return b; }
function rect(b, x, y, w, h, c) { for (let j = Math.max(0,y); j < Math.min(H, y+h); j++) for (let i = Math.max(0,x); i < Math.min(W, x+w); i++) { const k=(j*W+i)*3; b[k]=c[0]; b[k+1]=c[1]; b[k+2]=c[2]; } }
// A discord-ish dark UI: sidebar, header, rows of avatar + text bars. Many unrelated images share this look.
function darkUI(seed) {
  const r = rng(seed), bg = [47 + (r()*6|0), 49 + (r()*6|0), 54 + (r()*6|0)];
  const b = canvas(bg); rect(b, 0, 0, 160, H, [32,34,37]); rect(b, 160, 0, W-160, 48, [54,57,63]);
  const rows = 5 + (r()*6|0); let y = 70;
  for (let n = 0; n < rows && y < H-40; n++) {
    const accent = [80 + (r()*150|0), 80 + (r()*150|0), 80 + (r()*150|0)];
    rect(b, 180, y, 40, 40, accent);
    const lines = 1 + (r()*3|0);
    for (let l = 0; l < lines; l++) rect(b, 235, y + l*16, 80 + (r()*430|0), 9, l ? [185,187,190] : accent);
    y += Math.max(50, lines*16 + 18);
  }
  return b;
}
// light-theme variant and a "photo-like" blobby image
function lightUI(seed) { const r = rng(seed), b = canvas([245,246,247]); rect(b,0,0,W,56,[88+(r()*80|0),101,242]); let y=80; while (y<H-40){ rect(b,40+(r()*60|0),y,200+(r()*400|0),10,[60,60,70]); y+=26+(r()*20|0);} return b; }
function blobs(seed) { const r = rng(seed), b = canvas([r()*255|0, r()*255|0, r()*255|0]); for (let n=0;n<14;n++) rect(b, r()*W|0, r()*H|0, 60+(r()*300|0), 40+(r()*220|0), [r()*255|0, r()*255|0, r()*255|0]); return b; }
const png = b => sharp(b, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();

async function variants(buf) {
  const s = () => sharp(buf);
  return {
    jpeg60:   await s().jpeg({ quality: 60 }).toBuffer(),
    resize60: await s().resize(480, 360).png().toBuffer(),
    resize140:await s().resize(1120, 840).png().toBuffer(),
    brighter: await s().modulate({ brightness: 1.15 }).png().toBuffer(),
    border:   await s().extend({ top: 30, bottom: 30, left: 30, right: 30, background: '#202225' }).png().toBuffer(),
    headerbar:await s().extend({ top: 70, background: '#2b2d31' }).png().toBuffer(),
    asym:     await s().extend({ top: 44, bottom: 18, left: 12, right: 26, background: '#2b2d31' }).png().toBuffer(),
    crop8:    await s().extract({ left: 40, top: 30, width: 720, height: 540 }).png().toBuffer(),
  };
}


module.exports = { rng, darkUI, lightUI, blobs, png, variants, W, H };
