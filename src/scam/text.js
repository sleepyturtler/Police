// Matching by the text in an image (read by OCR, see ocr.js). Pure functions, no OCR engine needed.
//
// A scam image that was cropped no longer looks like the registered one, but the words that survive the crop still are the
// registered words. So the registered text and the incoming text are compared as sets of 3-character pieces ("trigrams"),
// which tolerates the small reading errors OCR makes at the cut edges ("1000" read as "10C"). A match needs most of the
// SHORTER text to appear in the longer one, and the two texts to be of comparable size, so that a short common phrase inside
// a long unrelated text never matches.
const { SCAM_OCR_MATCH, SCAM_OCR_MIN_CHARS, SCAM_OCR_MIN_CONFIDENCE, SCAM_OCR_MIN_LENGTH_RATIO, SCAM_OCR_MIN_WORDS } = require('../constants');
const { cmd } = require('../mentions');

// Lower case letters and digits only, single spaces, one-character leftovers dropped. English text only: other scripts are lost.
function normalizeText(raw) {
    return String(raw ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(t => t.length > 1).join(' ');
}

// Long enough to identify an image. Short or generic text (a logo, "OK", a username) is never used for matching.
const usableText = norm => !!norm && norm.length >= SCAM_OCR_MIN_CHARS && norm.split(' ').length >= SCAM_OCR_MIN_WORDS;

function trigramsOf(norm) { const s = new Set(); for (let i = 0; i + 3 <= norm.length; i++) s.add(norm.slice(i, i + 3)); return s; }

// null when the texts cannot match, otherwise { score } (0 to 1): the share of the shorter text found in the longer one.
function textSimilarity(a, b, tri = {}) {
    if (!usableText(a) || !usableText(b)) return null;
    const small = a.length <= b.length ? a : b, big = small === a ? b : a;
    if (small.length / big.length < SCAM_OCR_MIN_LENGTH_RATIO) return null;
    const ts = (small === a ? tri.a : tri.b) ?? trigramsOf(small), tb = (small === a ? tri.b : tri.a) ?? trigramsOf(big);
    if (!ts.size) return null;
    let shared = 0; for (const g of ts) if (tb.has(g)) shared++;
    const score = shared / ts.size;
    return score >= SCAM_OCR_MATCH ? { score } : null;
}

// Best text match among registered entries that carry text, or null. The entry's trigrams are cached on it.
function findTextMatch(norm, entries) {
    if (!usableText(norm)) return null;
    const mine = trigramsOf(norm); let best = null;
    for (const entry of entries) {
        if (!entry.ocr) continue;
        entry._tri ??= trigramsOf(entry.ocr);
        const r = textSimilarity(norm, entry.ocr, { a: mine, b: entry._tri }); if (!r) continue;
        if (!best || r.score > best.score) best = { entry, score: r.score };
    }
    return best;
}

// What OCR saw in an image, for the page shown when a scam image is registered: the text itself, and whether it is used.
// `details` is what readDetails() returns (null when OCR did not run); `off` is true when the server switched OCR off.
function describeRead(details, { off = false } = {}) {
    if (off) return `Text reading is switched off for this server (${cmd('scam config')}), so only the picture is matched.`;
    if (!details) return 'Text reading is switched off for the whole bot (SCAM_OCR=off), so only the picture is matched.';
    if (details.error) return `Text reading failed: ${details.error}. Only the picture is matched. On a slow host the limits can be raised with SCAM_OCR_REGISTER_TIMEOUT_MS and SCAM_OCR_WARMUP_MS.`.slice(0, 1024);
    if (details.tooSmall) return 'The image is too small to read any text from, so only the picture is matched.';
    // The text goes in a code block as plain characters: no formatting, links or mentions inside it can take effect.
    const shown = String(details.raw ?? '').replace(/[\x00-\x08\x0B-\x1F\x7F]/g, ' ').replace(/`/g, "'").trim();
    if (!shown) return 'No text was found in the image, so only the picture is matched.';
    const block = `\`\`\`\n${shown.length > 650 ? `${shown.slice(0, 650)}...` : shown}\n\`\`\``;
    if (details.usable) return `Read ${details.norm.split(' ').length} words (${details.confidence}% sure). They are stored, so a cropped copy of this image is also recognised by its text:\n${block}`.slice(0, 1024);
    const why = details.confidence < SCAM_OCR_MIN_CONFIDENCE ? `the reading is not clear enough (${details.confidence}% sure, it needs ${SCAM_OCR_MIN_CONFIDENCE}%)` : `there is too little of it (it needs at least ${SCAM_OCR_MIN_CHARS} letters and digits in ${SCAM_OCR_MIN_WORDS} words)`;
    return `Some text was seen but is not stored, because ${why}. Only the picture is matched:\n${block}`.slice(0, 1024);
}

module.exports = { describeRead, findTextMatch, normalizeText, textSimilarity, trigramsOf, usableText };
