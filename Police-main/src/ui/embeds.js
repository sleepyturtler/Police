// Embed and component builders for list, config and note views.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder } = require('discord.js');
const { cmd } = require('../mentions');
const { activeTimeouts, activeWarnings, configCache, getNotes } = require('../db');
const { getPath, multiPath, warnLabel, warningPathId } = require('../paths');
const { getGlobalScamHashes, getScamHashes, getScamProtConfig } = require('../scam/store');
const { client } = require('../client');
const { SCAM_GLOBAL_THRESHOLD } = require('../constants');
const { mentionEveryoneWarningField } = require('../helpers');

// ── Warnlist / Help ────────────────────────────────────────────────────────
function activeTimeoutsField(guildId) {
    const now = Date.now();
    const list = [...activeTimeouts.values()].filter(t => t.guildId === guildId && t.expiresAt > now);
    if (!list.length) return null;
    const shown = list.slice(0, 15).map(t => `• ${t.userTag} — ${t.durationDisplay ? `${t.durationDisplay}, ` : ''}expires <t:${Math.floor(t.expiresAt / 1000)}:R>`).join('\n');
    return { name: `⏱️ Active Timeouts (${list.length})`, value: list.length > 15 ? `${shown}\n*…and ${list.length - 15} more*` : shown };
}

function buildWarnlistEmbed(guildId, page) {
    const all = [...activeWarnings.values()].filter(w => w.guildId === guildId), byUser = {};
    for (const w of all) { byUser[w.userId] ??= []; byUser[w.userId].push(w); }
    const userIds = Object.keys(byUser), total = Math.max(1, Math.ceil(userIds.length / 10));
    page = Math.max(0, Math.min(page, total - 1));
    const embed = new EmbedBuilder().setColor('#FFA500').setTitle(`Active Warnings (${all.length})`).setTimestamp().setFooter({ text: total > 1 ? `Page ${page + 1} of ${total}` : `${userIds.length} user(s) warned` });
    const cfg = configCache.get(guildId), multi = !!cfg && multiPath(cfg); // path names are only shown when the server has more than one
    const toField = activeTimeoutsField(guildId);
    if (!userIds.length) { embed.setDescription('No active warnings in this server.'); if (toField) embed.addFields(toField); return { embed, totalPages: total, page }; }
    for (const uid of userIds.slice(page * 10, (page + 1) * 10)) {
        const w0 = byUser[uid][0];
        // A field value is limited to 1024 characters: a user with many warnings used to make the whole command fail.
        const lines = byUser[uid].map(w => `• ${warnLabel(w)}${multi ? ` (${getPath(cfg, warningPathId(w, cfg)).name})` : ''} - ${w.isForever ? 'Permanent' : `expires <t:${Math.floor(w.expiresAt / 1000)}:R>`}`).join('\n');
        embed.addFields({ name: String(w0.userTag || `<@${uid}>`).slice(0, 256), value: lines.length > 1024 ? `${lines.slice(0, 1000).replace(/\n[^\n]*$/, '')}\n\u2026 and more` : lines });
    }
    if (page === 0 && toField) embed.addFields(toField);
    return { embed, totalPages: total, page };
}

function warnlistRow(page, total, guildId) {
    const refresh = new ButtonBuilder().setCustomId(`wl_${page}_${guildId}`).setLabel('↻ Refresh').setStyle(ButtonStyle.Secondary);
    if (total <= 1) return [new ActionRowBuilder().addComponents(refresh)];
    return [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`wl_${page - 1}_${guildId}`).setLabel('◀ Prev').setStyle(ButtonStyle.Secondary).setDisabled(page === 0), refresh, new ButtonBuilder().setCustomId(`wl_${page + 1}_${guildId}`).setLabel('Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(page === total - 1))];
}

const refreshBtn = (id) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id).setLabel('↻ Refresh').setStyle(ButtonStyle.Secondary));

const customIdMatches = (id, prefixes) => prefixes.some(p => id.startsWith(p));

// Entries registered before full signatures existed are checked more strictly; re-adding the image upgrades them.
const legacyNote = h => h.thumb ? '' : '\n⚠️ Old format (hash only). Re-add this image with the add command to upgrade it.';

async function buildGlobalHashesEmbed() {
    const hashes = await getGlobalScamHashes();
    if (!hashes.length) return { embeds: [new EmbedBuilder().setColor('#5865F2').setTitle('Global Scam Image Registry').setDescription('No global scam images registered.')], components: [] };
    const embed = new EmbedBuilder().setColor('#5865F2').setTitle('Global Scam Image Registry').setTimestamp().setDescription(`**${hashes.length}** image${hashes.length>1?'s':''} registered — applies to **all servers**, always deletes + times out (distance threshold ${SCAM_GLOBAL_THRESHOLD}).`);
    for (const h of hashes.slice(0,20)) embed.addFields({ name: `ID ${h.id} — ${h.label}`, value: `Hash: \`${h.hash}\`${legacyNote(h)}` });
    if (hashes.length > 20) embed.setFooter({ text: `Showing first 20 of ${hashes.length}` });
    const components = [refreshBtn('globalhashes_refresh')];
    components.unshift(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('globalhashes_remove').setPlaceholder('Remove a global scam image…').addOptions(hashes.slice(0,25).map(h => ({ label: `ID ${h.id} — ${h.label}`.slice(0,100), value: `${h.id}` })))));
    return { embeds: [embed], components };
}

async function buildScamListEmbed(guildId) {
    const hashes = await getScamHashes(guildId), spc = await getScamProtConfig(guildId), meGuild = client.guilds.cache.get(guildId), warnField = meGuild ? mentionEveryoneWarningField(meGuild) : null;
    if (!hashes.length) { const emptyEmbed = new EmbedBuilder().setColor('#5865F2').setTitle('Scam Image Registry').setDescription(`No scam images registered. Use ${cmd('scam add')} to add one.`); if (warnField) emptyEmbed.addFields(warnField); return { embeds: [emptyEmbed], components: [] }; }
    const embed = new EmbedBuilder().setColor('#5865F2').setTitle('Scam Image Registry').setTimestamp().setDescription(`**${hashes.length}** image${hashes.length>1?'s':''} registered — detection **${spc.enabled?'enabled':'disabled'}**`).addFields({ name: 'Threshold', value: `${spc.threshold} (Hamming distance)`, inline: true }, { name: 'On Detection', value: [spc.deleteMsg?'Delete message':null, spc.timeoutMs?`Timeout ${spc.timeoutDisplay}`:null].filter(Boolean).join(' + ')||'No action', inline: true });
    if (warnField) embed.addFields(warnField);
    for (const h of hashes.slice(0,20)) embed.addFields({ name: `ID ${h.id} — ${h.label}`, value: `Hash: \`${h.hash}\` · Added by ${h.addedBy} <t:${Math.floor(h.addedAt/1000)}:R>${legacyNote(h)}` });
    if (hashes.length > 20) embed.setFooter({ text: `Showing first 20 of ${hashes.length}` });
    const components = [refreshBtn(`scamlist_refresh_${guildId}`)];
    components.unshift(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`scamlist_remove_${guildId}`).setPlaceholder('Remove a scam image…').addOptions(hashes.slice(0,25).map(h => ({ label: `ID ${h.id} — ${h.label}`.slice(0,100), value: `${h.id}` })))));
    return { embeds: [embed], components };
}

async function buildNoteViewEmbed(guildId, user) {
    const notes = await getNotes(guildId, user.id);
    if (!notes.length) return { embeds: [new EmbedBuilder().setColor('#5865F2').setTitle(`Notes — ${user.tag}`).setDescription('No notes found for this user.')], components: [] };
    const embed = new EmbedBuilder().setColor('#5865F2').setTitle(`Notes — ${user.tag}`).setTimestamp().setDescription(`${notes.length} note${notes.length>1?'s':''} on record.`);
    const shown = notes.slice(-10);
    for (const n of shown) embed.addFields({ name: `ID: ${n.id} — <t:${Math.floor(n.addedAt/1000)}:d> — ${n.addedBy}`, value: n.text });
    if (notes.length > 10) embed.setFooter({ text: `Showing last 10 of ${notes.length} notes` });
    const components = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`noteview_remove_${guildId}_${user.id}`).setPlaceholder('Remove a note…').addOptions(shown.slice(0,25).map(n => ({ label: `ID ${n.id} — ${n.text.slice(0,80)}`.slice(0,100), value: `${n.id}` }))))];
    return { embeds: [embed], components };
}

async function buildNoteListEmbed(guildId, user) {
    const notes = await getNotes(guildId, user.id);
    if (!notes.length) return new EmbedBuilder().setColor('#5865F2').setTitle(`Notes — ${user.tag}`).setDescription('No notes found for this user.');
    const embed = new EmbedBuilder().setColor('#5865F2').setTitle(`Notes — ${user.tag}`).setTimestamp().setDescription(`${notes.length} note${notes.length>1?'s':''} on record.`);
    const shown = notes.slice(-25);
    for (const n of shown) embed.addFields({ name: `ID: ${n.id} — <t:${Math.floor(n.addedAt/1000)}:d> — ${n.addedBy}`, value: n.text });
    if (notes.length > 25) embed.setFooter({ text: `Showing last 25 of ${notes.length} notes` });
    return embed;
}

// ── The /ban remove list ──────────────────────────────────────────────────
// A dropdown holds at most 25 options and a message at most 5 rows, so the banned users are spread over up to 4 dropdowns
// (100 users) with a row of page buttons under them when there are more. Everyone is reachable: the page buttons step through
// the whole list, sorted by name so the pages stay put between clicks.
const UNBAN_MENU_SIZE = 25, UNBAN_MENUS_PER_PAGE = 4, UNBAN_PAGE_SIZE = UNBAN_MENU_SIZE * UNBAN_MENUS_PER_PAGE;

// `list` is an array of bans ({ user, reason }). Returns { embeds, components } for the given page (0 based, clamped).
function buildUnbanList(list, guildId, page = 0) {
    const sorted = [...list].sort((a, b) => a.user.tag.toLowerCase().localeCompare(b.user.tag.toLowerCase()) || (a.user.id < b.user.id ? -1 : 1));
    const pages = Math.max(1, Math.ceil(sorted.length / UNBAN_PAGE_SIZE)), p = Math.min(Math.max(0, Number.isInteger(page) ? page : 0), pages - 1);
    const slice = sorted.slice(p * UNBAN_PAGE_SIZE, (p + 1) * UNBAN_PAGE_SIZE), first = p * UNBAN_PAGE_SIZE;
    const embed = new EmbedBuilder().setColor('#5865F2').setTitle('🔓 Unban a User').setDescription(`This server has **${sorted.length}** banned user${sorted.length === 1 ? '' : 's'}. Pick one from the dropdowns below to unban them${pages > 1 ? `, or use the buttons to see more.\n\nShowing **${first + 1} to ${first + slice.length}** of ${sorted.length} (page ${p + 1} of ${pages}), sorted by name.` : '.'}`);
    const rows = [];
    for (let i = 0; i < slice.length; i += UNBAN_MENU_SIZE) {
        const chunk = slice.slice(i, i + UNBAN_MENU_SIZE);
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`unban_select_${guildId}_${p}_${i / UNBAN_MENU_SIZE}`)
            .setPlaceholder(`Banned users ${first + i + 1} to ${first + i + chunk.length}`)
            .addOptions(chunk.map(b => ({ label: b.user.tag.slice(0, 100), description: `${b.user.id} | ${b.reason || 'No reason provided'}`.slice(0, 100), value: b.user.id })))));
    }
    if (pages > 1) rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`unban_page_${p - 1}_${guildId}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
        new ButtonBuilder().setCustomId(`unban_page_${p + 1}_${guildId}`).setLabel('Next').setStyle(ButtonStyle.Primary).setDisabled(p >= pages - 1)));
    return { embeds: [embed], components: rows, page: p, pages };
}

module.exports = { UNBAN_PAGE_SIZE, buildGlobalHashesEmbed, buildNoteListEmbed, buildNoteViewEmbed, buildScamListEmbed, buildUnbanList, buildWarnlistEmbed, customIdMatches, refreshBtn, warnlistRow };
