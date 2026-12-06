// Reads the text in an image (OCR) so a cropped copy of a registered scam image can still be recognised by its words.
// tesseract.js runs a WebAssembly engine in a worker thread (about 60 MB while loaded, a fraction of a second per image on
// a fast machine, a few seconds on a small host). Everything here is built so that it can only ever ADD matches:
//   - one image at a time, a short queue, and a timeout: a flood of images skips OCR instead of stalling the bot;
//   - the engine is loaded on first use and shut down after a while unused, to give its memory back;
//   - any failure returns null and the normal hash matching carries on as if OCR did not exist.
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { MAX_SCAM_IMAGE_PIXELS, SCAM_OCR_CACHE, SCAM_OCR_ENABLED, SCAM_OCR_IDLE_MS, SCAM_OCR_MIN_CONFIDENCE, SCAM_OCR_QUEUE_MAX, SCAM_OCR_TIMEOUT_MS } = require('../constants');
const { normalizeText, usableText } = require('./text');

const READ_WIDTH = 1600;   // wider images are scaled down before reading (small text is read fine at this size, and it is faster)
const MIN_SIDE = 120;      // smaller images hold no readable text worth matching
let workerPromise = null, idleTimer = null, pending = 0, chain = Promise.resolve();
const cache = new Map();   // image key -> normalized text, or '' for "no usable text"

function langPath() {
    try { return path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int'); } catch { return undefined; }
}

async function getWorker() {
    if (!workerPromise) {
        workerPromise = (async () => {
            const { createWorker } = require('tesseract.js'); // loaded only when OCR is first needed
            const worker = await createWorker('eng', 1, { langPath: langPath(), gzip: true, cachePath: path.join(os.tmpdir(), 'police-ocr'), errorHandler: e => console.error('ocr worker:', e?.message ?? e) });
            await worker.setParameters({ user_defined_dpi: '300' }); // images carry no resolution; without this the engine warns about it on every read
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

// Greyscale, stretched contrast, capped width: what the engine reads best, and cheap.
async function prepare(buffer) {
    const img = sharp(buffer, { limitInputPixels: MAX_SCAM_IMAGE_PIXELS }), meta = await img.metadata();
    if (!meta.width || !meta.height || meta.width < MIN_SIDE || meta.height < MIN_SIDE) return null;
    return img.rotate().greyscale().normalise().resize({ width: READ_WIDTH, withoutEnlargement: true }).png().toBuffer();
}

// What the engine sees in an image: the text as written, and how sure it is. null when the image is too small to hold any.
async function recognize(buffer) {
    const prepared = await prepare(buffer); if (!prepared) return null;
    const worker = await getWorker();
    let timer; const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('ocr timeout')), SCAM_OCR_TIMEOUT_MS); });
    try {
        const { data } = await Promise.race([worker.recognize(prepared), timeout]);
        return { raw: String(data.text ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), confidence: Math.round(data.confidence ?? 0) };
    } catch (e) { await stopWorker(); throw e; } // a hung or broken engine is thrown away and a new one starts next time
    finally { clearTimeout(timer); armIdle(); }
}

// The text used for matching: the normalized words when they are clear and long enough, otherwise ''.
async function read(buffer) {
    const r = await recognize(buffer); if (!r || r.confidence < SCAM_OCR_MIN_CONFIDENCE) return '';
    const norm = normalizeText(r.raw); return usableText(norm) ? norm : '';
}

// One job at a time. Without `wait` (reading an incoming image) a full queue skips the job; with it (registering) the job waits.
function schedule(work, wait) {
    if (!SCAM_OCR_ENABLED) return Promise.resolve(null);
    if (!wait && pending >= SCAM_OCR_QUEUE_MAX) return Promise.resolve(null);
    pending++;
    const job = chain.then(async () => {
        try { return await work(); }
        catch (e) { console.error('ocr failed:', e.message); return null; }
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

// Everything a registration page needs to show what was seen: { raw, confidence, norm, usable, tooSmall }, or null when OCR is off or failed.
function readDetails(buffer) {
    return schedule(async () => {
        const r = await recognize(buffer);
        if (!r) return { raw: '', confidence: 0, norm: '', usable: false, tooSmall: true };
        const norm = normalizeText(r.raw);
        return { raw: r.raw, confidence: r.confidence, norm, usable: r.confidence >= SCAM_OCR_MIN_CONFIDENCE && usableText(norm), tooSmall: false };
    }, true);
}

// The text to store with a registered image: usable text, or null.
const registerText = async buffer => { const d = await readDetails(buffer); return d?.usable ? d.norm : null; };

module.exports = { extractText, readDetails, registerText, stopWorker, _cache: cache };
