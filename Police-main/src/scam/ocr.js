// Reads the text in an image (OCR) so a cropped copy of a registered scam image can still be recognised by its words.
// tesseract.js runs a WebAssembly engine in a worker thread (about 60 MB while loaded, a fraction of a second per image on
// a fast machine, tens of seconds on a host with a tiny share of a CPU). Everything here is built so that it can only ever ADD matches:
//   - one image at a time, a short queue: a flood of images skips OCR instead of stalling the bot;
//   - the engine's slow first start is done once, in a warm-up with its own long limit, and never counts against an image;
//   - only the text part of an image is read (plain borders are cut away), at a size the engine reads well;
//   - a tilted image (a photo of a screen taken at an angle) is straightened first: the engine reads nothing from text tilted
//     more than a few degrees (measured: a photo rotated 12 degrees was read 0%, and 83 to 100% once straightened);
//   - the engine is shut down after a while unused, to give its memory back;
//   - any failure returns nothing and the normal hash matching carries on as if OCR did not exist.
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { MAX_SCAM_IMAGE_PIXELS, SCAM_OCR_CACHE, SCAM_OCR_DESKEW, SCAM_OCR_ENABLED, SCAM_OCR_IDLE_MS, SCAM_OCR_MIN_CONFIDENCE, SCAM_OCR_QUEUE_MAX, SCAM_OCR_REGISTER_TIMEOUT_MS, SCAM_OCR_TIMEOUT_MS, SCAM_OCR_WARMUP_MS } = require('../constants');
const { normalizeText, usableText } = require('./text');

const READ_WIDTH = 1600;    // wider images are scaled down before reading
const SMALL_WIDTH = 800;    // narrower ones are enlarged (at most 3 times) up to this: small text is read much better bigger
const MIN_WIDTH = 120, MIN_HEIGHT = 32; // smaller images hold no readable text worth matching (a thin strip of text is fine)
const PAD = 16;
// Straightening (see estimateSkew): the angle is searched on a small copy of the image, so it costs little even on a slow host.
const SKEW_WIDTH = 360;     // width of the copy the angle is searched on
const SKEW_MAX = 36;        // degrees searched in each direction
const SKEW_MIN = 2;         // a tilt smaller than this is left alone (the engine copes with it, and a straight image must stay untouched)
const SKEW_GAIN = 2;        // the best angle must line the text rows up this much better than no rotation (real tilts of 6 degrees or more score 3 to 40, straight pages 1 to 1.6, pure noise 1.4), or nothing is turned
const SKEW_ROTATE_WIDTH = 2000; // an image is shrunk to this width before it is turned, so a huge photo does not cost much memory
const SLOW_MS = 5000;       // an incoming image that takes longer than this to read is mentioned in the logs
let workerPromise = null, idleTimer = null, pending = 0, chain = Promise.resolve();
const cache = new Map();    // image key -> normalized text, or '' for "no usable text"
// The limits and the engine factory live in one object so tests can change them.
const settings = { timeoutMs: SCAM_OCR_TIMEOUT_MS, registerTimeoutMs: SCAM_OCR_REGISTER_TIMEOUT_MS, warmupMs: SCAM_OCR_WARMUP_MS, createWorker: null };

function langPath() {
    try { return path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int'); } catch { return undefined; }
}

function withTimeout(promise, ms, what) {
    let timer; const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Starts the engine and runs it once on a blank image. The first run is by far the slowest (the engine compiles itself), so it
// happens here, under its own long limit, instead of inside the first image's limit (where it used to make every attempt fail).
async function getWorker() {
    if (!workerPromise) {
        workerPromise = (async () => {
            const create = settings.createWorker ?? require('tesseract.js').createWorker; // loaded only when OCR is first needed
            const started = Date.now();
            const worker = await create('eng', 1, { langPath: langPath(), gzip: true, cachePath: path.join(os.tmpdir(), 'police-ocr'), errorHandler: e => console.error('ocr worker:', e?.message ?? e) });
            await worker.setParameters({ user_defined_dpi: '300' }); // images carry no resolution; without this the engine warns about it on every read
            const blank = await sharp({ create: { width: 240, height: 120, channels: 3, background: '#ffffff' } }).png().toBuffer();
            await withTimeout(worker.recognize(blank), settings.warmupMs, 'starting the text engine');
            console.log(`ocr: engine ready in ${((Date.now() - started) / 1000).toFixed(1)} s`);
            return worker;
        })().catch(e => { workerPromise = null; throw e; });
    }
    return workerPromise;
}

async function stopWorker() {
    clearTimeout(idleTimer); idleTimer = null;
    const p = workerPromise; workerPromise = null;
    if (p) { try { await (await p).terminate(); } catch {} }
}
const armIdle = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => { stopWorker(); }, SCAM_OCR_IDLE_MS); idleTimer.unref?.(); };

// The angle (degrees, positive is clockwise) to turn an image by so that its rows of text run level, or 0 when it is straight
// enough already or has no clear rows of text. Rows of text give a row-by-row brightness profile with sharp peaks and valleys
// only when they are level. So each row is averaged over its own pixels (the corners a turn leaves empty are not counted) and the
// angle is the one where neighbouring rows differ the most: slow changes (big blocks, corners) cancel out, rows of text do not.
// It is searched in 2 degree steps, then refined to 1 degree, on a small black-and-white copy (measured on 28 tilted photos
// and pages, the same angle as searching every degree, in 60% of the time).
async function estimateSkew(buffer, opts) {
    const { data, info } = await sharp(buffer, opts).rotate().greyscale().resize({ width: SKEW_WIDTH, withoutEnlargement: true }).normalise().threshold(140).raw().toBuffer({ resolveWithObject: true });
    let white = 0; for (let i = 0; i < data.length; i++) if (data[i]) white++;
    const bg = white * 2 > data.length ? 255 : 0; // the corners a turn leaves empty take the page's own colour
    const raw = { width: info.width, height: info.height, channels: 1 }, mask = Buffer.alloc(info.width * info.height, 255), seen = new Map(), none = { r: 0, g: 0, b: 0 };
    const spread = async angle => { // how strongly the rows alternate between text and gap at this angle
        if (seen.has(angle)) return seen.get(angle);
        const turn = (src, background) => sharp(src, { raw }).rotate(angle, { background }).raw().toBuffer({ resolveWithObject: true });
        const [img, inside] = await Promise.all([turn(data, { r: bg, g: bg, b: bg }), turn(mask, none)]); // `inside` marks the pixels that belong to the picture, not to the filled corners
        const w = img.info.width, h = img.info.height, c = img.info.channels, mean = new Float64Array(h), ok = new Uint8Array(h); let widest = 0; const cnt = new Float64Array(h); // a coloured background makes the result 3 channels, so the step is `c`
        for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) n += inside.data[(y * w + x) * c]; cnt[y] = n / 255; if (cnt[y] > widest) widest = cnt[y]; }
        for (let y = 0; y < h; y++) if (cnt[y] >= widest * 0.5) { let sum = 0; for (let x = 0; x < w; x++) sum += img.data[(y * w + x) * c] * inside.data[(y * w + x) * c] / 255; mean[y] = sum / cnt[y] / 255; ok[y] = 1; } // each row's average over its own pixels only
        let v = 0, pairs = 0; for (let y = 0; y + 1 < h; y++) if (ok[y] && ok[y + 1]) { v += (mean[y + 1] - mean[y]) ** 2; pairs++; } // row against the next row: slow trends (big blocks, corners) cancel, text rows do not
        v = pairs ? v / pairs : 0; seen.set(angle, v); return v;
    };
    let best = 0, bestV = await spread(0); const straight = bestV;
    if (!(straight > 0)) return 0; // one flat colour: no rows at all
    for (let a = -SKEW_MAX; a <= SKEW_MAX; a += 2) { if (!a) continue; const v = await spread(a); if (v > bestV) { bestV = v; best = a; } }
    const coarse = best; for (const a of [coarse - 1, coarse + 1]) { const v = await spread(a); if (v > bestV) { bestV = v; best = a; } } // then the whole degrees next to the best 2-degree step
    return Math.abs(best) >= SKEW_MIN && bestV >= straight * SKEW_GAIN ? best : 0;
}

// What the engine reads best: greyscale, the plain border around the content cut away, enlarged when small and shrunk when very
// wide, with a little margin. Cutting the border means a screenshot of a few lines of text on a big white page is read as a small
// strip, not a full page. null for an image too small to hold any text.
async function prepare(buffer) {
    const opts = { limitInputPixels: MAX_SCAM_IMAGE_PIXELS };
    const meta = await sharp(buffer, opts).metadata();
    if (!meta.width || !meta.height || meta.width < MIN_WIDTH || meta.height < MIN_HEIGHT) return null;
    let work = sharp(buffer, opts).rotate().greyscale(), width = meta.width;
    const angle = SCAM_OCR_DESKEW ? await estimateSkew(buffer, opts).catch(() => 0) : 0; // any failure just means the image is read as it is
    if (angle) { // sharp turns only once per step, so the camera's own rotation (EXIF) is applied first, then the tilt
        try {
            const upright = await work.resize({ width: Math.min(meta.width, SKEW_ROTATE_WIDTH), withoutEnlargement: true }).png({ compressionLevel: 1 }).toBuffer();
            const edge = (await sharp(upright).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer())[0]; // the corners the turn leaves empty take the page's own colour (the one the trim below cuts away)
            const turned = await sharp(upright).rotate(angle, { background: { r: edge, g: edge, b: edge } }).png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
            work = sharp(turned.data); width = turned.info.width;
        } catch { work = sharp(buffer, opts).rotate().greyscale(); width = meta.width; }
    }
    try { // fails on an image that is one flat colour, which has nothing to cut
        const t = await work.clone().trim({ threshold: 25 }).toBuffer({ resolveWithObject: true });
        if (t.info.width >= 40 && t.info.height >= 12) { work = sharp(t.data); width = t.info.width; }
    } catch { /* keep the whole image */ }
    const target = width < SMALL_WIDTH ? Math.min(width * 3, SMALL_WIDTH) : Math.min(width, READ_WIDTH);
    return work.extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, extendWith: 'copy' }).resize({ width: Math.round(target + 2 * PAD) }).normalise().png().toBuffer();
}

// What the engine sees in an image: the text as written, and how sure it is. null when the image is too small to hold any.
async function recognize(buffer, timeoutMs) {
    const prepared = await prepare(buffer); if (!prepared) return null;
    const worker = await getWorker(); // outside the image's own limit
    const started = Date.now();
    try {
        const { data } = await withTimeout(worker.recognize(prepared), timeoutMs, 'reading the image');
        const raw = String(data.text ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), took = Date.now() - started;
        if (took > SLOW_MS) console.log(`ocr: reading took ${(took / 1000).toFixed(1)} s (${raw.length} characters)`);
        return { raw, confidence: Math.round(data.confidence ?? 0) };
    } catch (e) { await stopWorker(); throw e; } // a hung or broken engine is thrown away and a new one starts next time
    finally { armIdle(); }
}

// The text used for matching: the normalized words when they are clear and long enough, otherwise ''.
async function read(buffer) {
    const r = await recognize(buffer, settings.timeoutMs); if (!r || r.confidence < SCAM_OCR_MIN_CONFIDENCE) return '';
    const norm = normalizeText(r.raw); return usableText(norm) ? norm : '';
}

// One job at a time. Without `wait` (reading an incoming image) a full queue skips the job; with it (registering) the job waits.
// `onError` turns a failure into a result; without it a failure gives null.
function schedule(work, wait, onError = null) {
    if (!SCAM_OCR_ENABLED) return Promise.resolve(null);
    if (!wait && pending >= SCAM_OCR_QUEUE_MAX) return Promise.resolve(null);
    pending++;
    const job = chain.then(async () => {
        try { return await work(); }
        catch (e) { console.error('ocr failed:', e.message); return onError ? onError(e) : null; }
        finally { pending--; }
    });
    chain = job.then(() => {}, () => {});
    return job;
}

// The normalized text of an image, '' when it has no usable text, null when OCR was skipped or failed. `key` (the image's hash)
// makes a repeated image free.
function extractText(buffer, key = null, { wait = false } = {}) {
    if (key && cache.has(key)) return Promise.resolve(cache.get(key));
    return schedule(async () => {
        const text = await read(buffer);
        if (key) { cache.set(key, text); if (cache.size > SCAM_OCR_CACHE) cache.delete(cache.keys().next().value); }
        return text;
    }, wait);
}

// Everything a registration page needs to show what was seen: { raw, confidence, norm, usable, tooSmall }, { error } when reading
// failed (with the reason), or null when OCR is switched off for the whole bot.
function readDetails(buffer) {
    return schedule(async () => {
        const r = await recognize(buffer, settings.registerTimeoutMs);
        if (!r) return { raw: '', confidence: 0, norm: '', usable: false, tooSmall: true };
        const norm = normalizeText(r.raw);
        return { raw: r.raw, confidence: r.confidence, norm, usable: r.confidence >= SCAM_OCR_MIN_CONFIDENCE && usableText(norm), tooSmall: false };
    }, true, e => ({ error: e.message, raw: '', confidence: 0, norm: '', usable: false }));
}

// The text to store with a registered image: usable text, or null.
const registerText = async buffer => { const d = await readDetails(buffer); return d?.usable ? d.norm : null; };

module.exports = { estimateSkew, extractText, prepare, readDetails, registerText, settings, stopWorker, _cache: cache };
