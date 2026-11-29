// Premade reasons: short texts a moderator can pick (or autocomplete) when warning, timing out, kicking or banning.
// They belong to the whole server, not to a warning path, because timeouts, kicks and bans have no path.
//
// Storage: cfg.reasons = [{ id, text }]. A server that never touched them gets the examples below the first time they
// are read, and from then on they are ordinary entries that can be edited or removed like any other. An empty list is
// kept empty: only a config with no cfg.reasons at all gets the examples.
const { MAX_REASONS, REASON_MAX_LENGTH } = require('./constants');
const { getConfig, saveConfig } = require('./db');

const EXAMPLE_REASONS = ['Spamming', 'Harassing other members'];

const clean = s => String(s ?? '').replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX_LENGTH);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// The server's reasons. Seeds the examples into the cached config when it has none yet (they are saved with the next change).
function reasonList(cfg) {
    if (!Array.isArray(cfg.reasons)) cfg.reasons = EXAMPLE_REASONS.map((text, i) => ({ id: `r${i + 1}`, text }));
    return cfg.reasons;
}

// One more than the highest number in use, so a removed reason's id is not handed to a different reason right away.
const nextId = list => `r${Math.max(0, ...list.map(r => Number(String(r.id).slice(1)) || 0)) + 1}`;

// Runs fn(list) on the editable list and saves unless fn returns { error }. fn must validate before it changes anything.
async function editReasons(guildId, fn) {
    const cfg = await getConfig(guildId), list = reasonList(cfg), out = (await fn(list)) ?? {};
    if (!out.error) saveConfig(guildId, cfg);
    return out;
}

// Adds several reasons at once (one per entry). Duplicates and empty entries are skipped, and the list is capped.
async function addReasons(guildId, texts) {
    return editReasons(guildId, list => {
        const added = [], skipped = []; let full = 0;
        for (const raw of texts) {
            const text = clean(raw); if (!text) continue;
            if (list.some(r => same(r.text, text))) { skipped.push(text); continue; }
            if (list.length >= MAX_REASONS) { full++; continue; }
            list.push({ id: nextId(list), text }); added.push(text);
        }
        if (!added.length) return { error: full ? `A server can have at most ${MAX_REASONS} reasons. Remove one first.` : skipped.length ? 'Those reasons already exist.' : 'Type at least one reason.' };
        return { added, skipped, full };
    });
}

async function editReason(guildId, id, newText) {
    return editReasons(guildId, list => {
        const r = list.find(x => x.id === id); if (!r) return { error: 'That reason no longer exists.' };
        const text = clean(newText); if (!text) return { error: 'The reason cannot be empty.' };
        if (list.some(x => x.id !== id && same(x.text, text))) return { error: `**${text}** already exists.` };
        const before = r.text; r.text = text; return { before, text };
    });
}

async function removeReason(guildId, id) {
    return editReasons(guildId, list => {
        const i = list.findIndex(x => x.id === id); if (i < 0) return { error: 'That reason no longer exists.' };
        const [gone] = list.splice(i, 1); return { text: gone.text };
    });
}

// Autocomplete choices for a typed query: reasons that contain it, best (earliest) match first. Free text is still allowed by Discord.
function reasonChoices(cfg, query) {
    const q = String(query ?? '').trim().toLowerCase();
    return reasonList(cfg).map(r => ({ r, at: r.text.toLowerCase().indexOf(q) })).filter(x => !q || x.at >= 0).sort((a, b) => a.at - b.at)
        .slice(0, 25).map(x => ({ name: x.r.text, value: x.r.text }));
}

module.exports = { EXAMPLE_REASONS, addReasons, clean, editReason, reasonChoices, reasonList, removeReason };
