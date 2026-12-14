// Warning paths: independent ladders inside one server. Each path has its own named levels (role + duration), escalation
// rules, timeout escalations and level cap. Strikes on one path never count toward another.
//
// Storage: cfg.paths = { [id]: { name, emoji, description, levels, escalation } }. A level is
// { name, roleId, roleName, durationMs, isForever, durationDisplay }; the name is how moderators pick it ("Final warning").
// Servers that used offenses keep that old array in their config untouched. It is simply not read any more.
// A server configured before paths existed has no cfg.paths. Its old cfg.levels / cfg.escalation are shown as a path
// called "Discord" without writing anything. The first edit copies them into cfg.paths and leaves the old keys exactly
// as they were, so rolling back to an older build still finds the old setup.
const { LEVEL_NAME_MAX_LENGTH, MAX_PATHS } = require('./constants');
const { activeWarnings, getConfig, saveConfig } = require('./db');

const LEGACY_ID = 'discord';
const clone = x => JSON.parse(JSON.stringify(x));
const norm = (s, n) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const slug = name => String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'path';

const DEFAULT_PATH_NAME = 'Default path';
const legacyPath = cfg => ({ name: DEFAULT_PATH_NAME, emoji: '', description: '', levels: cfg.levels ?? {}, escalation: cfg.escalation ?? { thresholds: {} } });

// ── Reading ────────────────────────────────────────────────────────────────
// An earlier build named the migrated path "Discord" with a speech bubble. Nobody chose that, so it shows as the default path now.
function renameOldDefault(paths) {
    const p = paths[LEGACY_ID];
    if (p && p.name === 'Discord' && p.emoji === '\u{1F4AC}' && p.description === 'Offenses on Discord') { p.name = DEFAULT_PATH_NAME; p.emoji = ''; p.description = ''; }
    return paths;
}
const getPaths = cfg => (cfg.paths && Object.keys(cfg.paths).length ? renameOldDefault(cfg.paths) : { [LEGACY_ID]: legacyPath(cfg) });
const defaultPathId = cfg => Object.keys(getPaths(cfg))[0];

// One path with its id attached. An unknown id falls back to the first path. The nested objects are the stored ones.
function getPath(cfg, id) {
    const all = getPaths(cfg), key = all[id] ? id : defaultPathId(cfg), p = all[key];
    p.levels ??= {}; p.escalation ??= { thresholds: {} }; p.escalation.thresholds ??= {};
    return { id: key, ...p };
}
const pathList = cfg => Object.keys(getPaths(cfg)).map(id => getPath(cfg, id));
const multiPath = cfg => Object.keys(getPaths(cfg)).length > 1;
const pathLabel = p => `${p.emoji ? p.emoji + ' ' : ''}${p.name}`;

// Which path a stored warning belongs to. Warnings issued before paths existed (or on a path since removed) belong to the first path.
function warningPathId(w, cfg) { const all = getPaths(cfg); return w.pathId && all[w.pathId] ? w.pathId : defaultPathId(cfg); }

// ── Level names ────────────────────────────────────────────────────────────
// "Final warning (Level 2)" for a named level, "Level 2" for one that has no name yet (older servers, timeout-only steps).
const levelLabel = (path, n) => { const name = path?.levels?.[n]?.name; return name ? `${name} (Level ${n})` : `Level ${n}`; };
// The same for a stored warning, from the name saved with it, so renaming a level later does not rewrite history.
const warnLabel = w => (w?.levelName ? `${w.levelName} (Level ${w.level})` : `Level ${w?.level}`);
const cleanLevelName = s => String(s ?? '').replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LEVEL_NAME_MAX_LENGTH);

// Reads "2", "Level 2" or a level name ("final warning", or a start of it) as one of the path's warnable levels.
function resolveLevel(path, input) {
    const q = String(input ?? '').trim().toLowerCase().replace(/^level\s+/, ''), levels = warnableLevels(path);
    if (!q) return { error: 'Give a level number or a level name.' };
    if (/^\d+$/.test(q)) { const n = parseInt(q, 10); return levels.includes(n) ? { level: n } : { error: `Level ${n} is not configured.` }; }
    const named = levels.filter(n => path.levels[n].name), exact = named.filter(n => path.levels[n].name.toLowerCase() === q);
    if (exact.length === 1) return { level: exact[0] };
    const part = named.filter(n => path.levels[n].name.toLowerCase().includes(q));
    if (part.length === 1) return { level: part[0] };
    return { error: part.length > 1 ? `More than one level matches "${input}". Use the number or the full name.` : `No level is called "${input}".` };
}

// Autocomplete choices: every warnable level whose name, number or role matches the typed text. The value is the number.
function levelChoices(path, query) {
    const q = String(query ?? '').trim().toLowerCase();
    return warnableLevels(path).filter(n => !q || String(n).startsWith(q) || levelLabel(path, n).toLowerCase().includes(q) || (path.levels[n].roleName || '').toLowerCase().includes(q))
        .slice(0, 25).map(n => ({ name: `${levelLabel(path, n)}${path.levels[n].roleName ? ` - ${path.levels[n].roleName}` : ''}`.slice(0, 100), value: `${n}` }));
}

// Display lines counting warnings per level, grouped by path ("Level 1: **2**", or "In-game, Level 1: **2**" on a server with several paths).
function levelCounts(cfg, items) {
    const multi = multiPath(cfg), counts = new Map(), order = Object.keys(getPaths(cfg));
    for (const w of items) { const key = `${warningPathId(w, cfg)}|${w.level}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
    return [...counts.entries()].map(([key, c]) => { const [pid, level] = key.split('|'); return { pid, level: Number(level), c }; })
        .sort((a, b) => order.indexOf(a.pid) - order.indexOf(b.pid) || a.level - b.level)
        .map(({ pid, level, c }) => `${multi ? `${getPath(cfg, pid).name}, ` : ''}${levelLabel(getPath(cfg, pid), level)}: **${c}**`);
}

// Levels a moderator can pick when issuing a warning (a timeout-only level has no role to give).
const warnableLevels = path => Object.keys(path.levels).map(Number).filter(n => !path.levels[n].isTimeoutLevel).sort((a, b) => a - b);

// ── Writing ────────────────────────────────────────────────────────────────
// Runs fn(paths, cfg) on the editable paths (migrating the old setup first if needed) and saves unless fn returns { error }.
// fn must validate before it changes anything.
async function editPaths(guildId, fn) {
    const cfg = await getConfig(guildId);
    if (!cfg.paths || !Object.keys(cfg.paths).length) cfg.paths = { [LEGACY_ID]: clone(legacyPath(cfg)) };
    const out = (await fn(cfg.paths, cfg)) ?? {};
    if (!out.error) saveConfig(guildId, cfg);
    return out;
}

function uniqueId(paths, name) { const base = slug(name); let id = base, i = 2; while (paths[id]) id = `${base.slice(0, 17)}-${i++}`; return id; }

async function addPath(guildId, { name, emoji, description }) {
    return editPaths(guildId, paths => {
        if (Object.keys(paths).length >= MAX_PATHS) return { error: `A server can have at most ${MAX_PATHS} warning paths.` };
        const n = norm(name, 30); if (!n) return { error: 'The path needs a name.' };
        if (Object.values(paths).some(p => p.name.toLowerCase() === n.toLowerCase())) return { error: `A path called **${n}** already exists.` };
        const id = uniqueId(paths, n);
        paths[id] = { name: n, emoji: norm(emoji, 8), description: norm(description, 100), levels: {}, escalation: { thresholds: {} } };
        return { id };
    });
}

async function renamePath(guildId, id, { name, emoji }) {
    return editPaths(guildId, paths => {
        const p = paths[id]; if (!p) return { error: 'That path no longer exists.' };
        const n = norm(name, 30); if (!n) return { error: 'The path needs a name.' };
        if (Object.entries(paths).some(([k, o]) => k !== id && o.name.toLowerCase() === n.toLowerCase())) return { error: `A path called **${n}** already exists.` };
        p.name = n; p.emoji = norm(emoji, 8); return {};
    });
}

async function removePath(guildId, id) {
    return editPaths(guildId, (paths, cfg) => {
        if (!paths[id]) return { error: 'That path no longer exists.' };
        if (Object.keys(paths).length <= 1) return { error: 'You cannot remove the only path.' };
        const active = [...activeWarnings.values()].filter(w => w.guildId === guildId && warningPathId(w, cfg) === id).length;
        if (active) return { error: `**${paths[id].name}** still has ${active} active warning${active === 1 ? '' : 's'}. Remove them or let them expire first.` };
        delete paths[id]; return {};
    });
}

// A name must be unique inside its path, whatever its capitalisation. `except` is the level being (re)named.
const nameTaken = (p, name, except) => Object.entries(p.levels).some(([n, l]) => Number(n) !== except && l.name && l.name.toLowerCase() === name.toLowerCase());

// Adds a level, or replaces it if the number is already configured. `data` is { name, roleId, roleName, durationMs, isForever, durationDisplay }.
async function setLevel(guildId, pathId, level, data) {
    return editPaths(guildId, paths => {
        const p = paths[pathId]; if (!p) return { error: 'That path no longer exists.' };
        const name = data.name === undefined ? undefined : cleanLevelName(data.name);
        if (data.name !== undefined && !name) return { error: 'The level needs a name.' };
        if (name && nameTaken(p, name, level)) return { error: `A level called **${name}** already exists on this path. Names must be different.` };
        const existed = !!p.levels[level]; p.levels[level] = name === undefined ? data : { ...data, name }; return { existed };
    });
}

// Gives an existing level a new name without touching its role or duration.
async function renameLevel(guildId, pathId, level, newName) {
    return editPaths(guildId, paths => {
        const l = paths[pathId]?.levels?.[level]; if (!l) return { error: `Level ${level} is not configured.` };
        if (l.isTimeoutLevel) return { error: 'A timeout-only step has no role, so it cannot be named.' };
        const name = cleanLevelName(newName); if (!name) return { error: 'The level needs a name.' };
        if (nameTaken(paths[pathId], name, level)) return { error: `A level called **${name}** already exists on this path. Names must be different.` };
        const before = l.name || null; l.name = name; return { before, name };
    });
}

// Removing a level also removes the escalation rules that would lead to it or start from it, so none is left pointing at nothing.
async function removeLevel(guildId, pathId, level) {
    return editPaths(guildId, paths => {
        const p = paths[pathId]; if (!p?.levels[level]) return { error: `Level ${level} is not configured.` };
        const esc = p.escalation ??= { thresholds: {} }; esc.thresholds ??= {}; const removed = [];
        delete p.levels[level];
        if (esc.thresholds[level] != null) { delete esc.thresholds[level]; removed.push(`${level} to ${level + 1}`); }
        if (esc.thresholds[level - 1] != null) { delete esc.thresholds[level - 1]; removed.push(`${level - 1} to ${level}`); }
        if (esc.timeouts?.[level]) { delete esc.timeouts[level]; removed.push(`${level - 1} to ${level} (timeout)`); }
        if (esc.timeouts?.[level + 1]) { delete esc.timeouts[level + 1]; removed.push(`${level} to ${level + 1} (timeout)`); }
        return { removed };
    });
}

// A threshold rule: `threshold` active warnings at `level` become one at level + 1. With a timeout it is a timeout rule instead.
async function addRule(guildId, pathId, { level, threshold, timeout }) {
    return editPaths(guildId, paths => {
        const p = paths[pathId]; if (!p) return { error: 'That path no longer exists.' };
        if (!Number.isInteger(level) || level < 1 || level > 99) return { error: 'The starting level must be between 1 and 99.' };
        if (!Number.isInteger(threshold) || threshold < 2 || threshold > 50) return { error: 'The threshold must be between 2 and 50.' };
        const target = level + 1; if (!p.levels[level]) return { error: `Level ${level} is not configured on this path. Add it first.` };
        const esc = p.escalation ??= { thresholds: {} }; esc.thresholds ??= {};
        if (timeout) {
            if (!p.levels[target]) p.levels[target] = { isTimeoutLevel: true, timeoutDurationMs: timeout.ms, timeoutDisplay: timeout.display };
            esc.timeouts ??= {}; esc.timeouts[target] = { durationMs: timeout.ms, durationDisplay: timeout.display, threshold };
        } else {
            if (!p.levels[target]) return { error: `Level ${target} is not configured on this path. Add it first.` };
            esc.thresholds[level] = threshold;
        }
        return { target };
    });
}

async function removeRule(guildId, pathId, kind, level) {
    return editPaths(guildId, paths => {
        const esc = paths[pathId]?.escalation; if (!esc) return { error: 'That path no longer exists.' };
        if (kind === 't' && esc.thresholds?.[level] != null) delete esc.thresholds[level];
        else if (kind === 'o' && esc.timeouts?.[level]) delete esc.timeouts[level];
        else return { error: 'That rule no longer exists.' };
        return {};
    });
}

async function setCap(guildId, pathId, cap) {
    return editPaths(guildId, paths => {
        const p = paths[pathId]; if (!p) return { error: 'That path no longer exists.' };
        if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > 100)) return { error: 'The cap must be between 1 and 100.' };
        const esc = p.escalation ??= { thresholds: {} }; if (cap === null) delete esc.cap; else esc.cap = cap; return {};
    });
}

module.exports = {
    DEFAULT_PATH_NAME, LEGACY_ID, addPath, nameTaken, addRule, cleanLevelName, defaultPathId, getPath, getPaths, levelChoices, levelCounts, levelLabel, multiPath, pathLabel, pathList,
    removeLevel, removePath, removeRule, renameLevel, renamePath, resolveLevel, setCap, setLevel, warnLabel, warnableLevels, warningPathId,
};
