// Scam image hash registry (per server and global) and scam protection config.
const { getConfig, pool } = require('../db');
const { SCAM_DEFAULT_THRESHOLD, SCAM_FLAT_MIN_STDDEV, SCAM_MAX_THRESHOLD } = require('../constants');
const { stdDev } = require('./hashing');

const scamHashCache = new Map();

// Pending near-match review actions: pendingId -> { hash, sig, label, attUrl, dims }
const pendingNearMatches = new Map();

// Entries registered before signatures existed have no phash/thumb (see isLegacy in match.js).
const SCAM_COLS = 'id, hash, phash, thumb, width, height, label, added_by, added_at, ocr';
const GLOBAL_COLS = 'id, hash, phash, thumb, width, height, label, ocr';

function rowToEntry(r, global = false) {
    const thumb = r.thumb ?? null;
    const entry = { id: r.id, hash: r.hash, phash: r.phash ?? null, thumb, width: r.width ?? null, height: r.height ?? null, label: r.label, addedBy: r.added_by, addedAt: r.added_at, ocr: r.ocr ?? null, flat: thumb ? stdDev(thumb) < SCAM_FLAT_MIN_STDDEV : false };
    if (global) entry.global = true;
    return entry;
}

async function getScamHashes(guildId) {
    if (scamHashCache.has(guildId)) return scamHashCache.get(guildId);
    const res = await pool.query(`SELECT ${SCAM_COLS} FROM scam_hashes WHERE guild_id = $1 ORDER BY id`, [guildId]);
    const hashes = res.rows.map(r => rowToEntry(r));
    scamHashCache.set(guildId, hashes); return hashes;
}

// `ocr` is the normalized text read from the image (see ocr.js), or null. It lets a cropped copy be recognised by its words.
// Loads every server's registered scam images into memory (at startup). It selects the same columns as every other query, so a
// column added later (like `ocr`) cannot be forgotten here, which once left registered images without their text after a restart.
async function loadScamHashCache() {
    const res = await pool.query(`SELECT guild_id, ${SCAM_COLS} FROM scam_hashes ORDER BY id`);
    scamHashCache.clear();
    for (const r of res.rows) { const arr = scamHashCache.get(r.guild_id) ?? []; arr.push(rowToEntry(r)); scamHashCache.set(r.guild_id, arr); }
    return scamHashCache.size;
}

async function addScamHash(guildId, sig, label, addedBy, ocr = null) {
    const res = await pool.query(`INSERT INTO scam_hashes (guild_id, hash, phash, thumb, width, height, label, added_by, added_at, ocr) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${SCAM_COLS}`, [guildId, sig.dhash, sig.phash, sig.thumb, sig.width, sig.height, label, addedBy, Date.now(), ocr]);
    const entry = rowToEntry(res.rows[0]);
    const cached = scamHashCache.get(guildId) ?? []; cached.push(entry); scamHashCache.set(guildId, cached); return entry;
}

// Gives an old dHash-only entry a full signature, from a fresh copy of the same image (and its text, when there is some).
async function upgradeScamHash(guildId, id, sig, ocr = null) {
    const res = await pool.query(`UPDATE scam_hashes SET hash = $3, phash = $4, thumb = $5, width = $6, height = $7, ocr = COALESCE($8, ocr) WHERE guild_id = $1 AND id = $2 RETURNING ${SCAM_COLS}`, [guildId, id, sig.dhash, sig.phash, sig.thumb, sig.width, sig.height, ocr]);
    if (!res.rowCount) return null;
    const entry = rowToEntry(res.rows[0]);
    scamHashCache.set(guildId, (scamHashCache.get(guildId) ?? []).map(h => h.id === id ? entry : h)); return entry;
}

// Adds (or replaces) the stored text of an existing entry, from a fresh copy of the same image.
async function setScamOcr(guildId, id, ocr) {
    const res = await pool.query(`UPDATE scam_hashes SET ocr = $3 WHERE guild_id = $1 AND id = $2 RETURNING ${SCAM_COLS}`, [guildId, id, ocr]);
    if (!res.rowCount) return null;
    const entry = rowToEntry(res.rows[0]);
    scamHashCache.set(guildId, (scamHashCache.get(guildId) ?? []).map(h => h.id === id ? entry : h)); return entry;
}

async function removeScamHash(guildId, id) {
    const res = await pool.query('DELETE FROM scam_hashes WHERE guild_id = $1 AND id = $2', [guildId, id]);
    if (res.rowCount > 0) scamHashCache.set(guildId, (scamHashCache.get(guildId) ?? []).filter(h => h.id !== id));
    return res.rowCount > 0;
}

async function addGlobalScamHash(sig, label, addedBy, ocr = null) {
    const res = await pool.query('INSERT INTO global_scam_hashes (hash, phash, thumb, width, height, label, added_by, added_at, ocr) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ' + GLOBAL_COLS, [sig.dhash, sig.phash, sig.thumb, sig.width, sig.height, label, addedBy, Date.now(), ocr]);
    const entry = rowToEntry(res.rows[0], true);
    if (globalScamHashCache !== null) globalScamHashCache.push(entry);
    return entry;
}

async function upgradeGlobalScamHash(id, sig, ocr = null) {
    const res = await pool.query('UPDATE global_scam_hashes SET hash = $2, phash = $3, thumb = $4, width = $5, height = $6, ocr = COALESCE($7, ocr) WHERE id = $1 RETURNING ' + GLOBAL_COLS, [id, sig.dhash, sig.phash, sig.thumb, sig.width, sig.height, ocr]);
    if (!res.rowCount) return null;
    const entry = rowToEntry(res.rows[0], true);
    if (globalScamHashCache !== null) globalScamHashCache = globalScamHashCache.map(h => h.id === id ? entry : h);
    return entry;
}

async function setGlobalScamOcr(id, ocr) {
    const res = await pool.query('UPDATE global_scam_hashes SET ocr = $2 WHERE id = $1 RETURNING ' + GLOBAL_COLS, [id, ocr]);
    if (!res.rowCount) return null;
    const entry = rowToEntry(res.rows[0], true);
    if (globalScamHashCache !== null) globalScamHashCache = globalScamHashCache.map(h => h.id === id ? entry : h);
    return entry;
}

async function removeGlobalScamHash(id) {
    const res = await pool.query('DELETE FROM global_scam_hashes WHERE id = $1', [id]);
    if (res.rowCount > 0 && globalScamHashCache !== null) globalScamHashCache = globalScamHashCache.filter(h => h.id !== id);
    return res.rowCount > 0;
}

// Global hashes — can also be managed in DB directly:
// INSERT INTO global_scam_hashes (hash, label, added_by, added_at) VALUES ('...', 'label', 'admin', extract(epoch from now())*1000);
let globalScamHashCache = null;

async function getGlobalScamHashes() {
    if (globalScamHashCache !== null) return globalScamHashCache;
    const res = await pool.query(`SELECT ${GLOBAL_COLS} FROM global_scam_hashes ORDER BY id`);
    if (globalScamHashCache !== null) return globalScamHashCache; // another caller finished first: keep one shared list
    globalScamHashCache = res.rows.map(r => rowToEntry(r, true)); return globalScamHashCache;
}

setInterval(() => { globalScamHashCache = null; }, 5 * 60 * 1000);

// The threshold is clamped to SCAM_MAX_THRESHOLD: servers that saved the old, looser values (up to 20) get the stricter cap.
async function getScamProtConfig(guildId) {
    const cfg = await getConfig(guildId), spc = { enabled: true, threshold: SCAM_DEFAULT_THRESHOLD, timeoutMs: 5 * 60 * 1000, timeoutDisplay: '5m', deleteMsg: true, ocr: true, ...cfg.scamProt };
    spc.threshold = Math.min(Math.max(0, spc.threshold), SCAM_MAX_THRESHOLD); return spc;
}

// A module-level `let` cannot be reassigned from another file, so other modules call this.
function clearGlobalScamHashCache() { globalScamHashCache = null; }

module.exports = { addGlobalScamHash, addScamHash, clearGlobalScamHashCache, getGlobalScamHashes, getScamHashes, getScamProtConfig, pendingNearMatches, removeGlobalScamHash, removeScamHash, loadScamHashCache, rowToEntry, scamHashCache, setGlobalScamOcr, setScamOcr, upgradeGlobalScamHash, upgradeScamHash };
