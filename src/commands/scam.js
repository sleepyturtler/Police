// /scam and /globalhashes.
const { MessageFlags } = require('discord.js');
const { MAX_TIMEOUT_MS, OWNER_ID, SCAM_GLOBAL_THRESHOLD } = require('../constants');
const { buildGlobalHashesEmbed, buildScamListEmbed } = require('../ui/embeds');
const { computeSignature, fetchImageBuffer } = require('../scam/hashing');
const { readDetails } = require('../scam/ocr');
const { describeRead } = require('../scam/text');
const { findMatch } = require('../scam/match');
const { addGlobalScamHash, addScamHash, getGlobalScamHashes, getScamHashes, getScamProtConfig, setGlobalScamOcr, setScamOcr, upgradeGlobalScamHash, upgradeScamHash } = require('../scam/store');
const { formatDuration, logChange, mentionEveryoneWarningField, parseDuration } = require('../helpers');
const { getConfig, saveConfig } = require('../db');

// Shown after registering an image: its label, ID and hashes, plus a warning when it has too little detail to match reliably.
// `read` says what text reading saw: readDetails()'s result, 'off' when the server switched it off, or null when it did not run.
function signatureEmbed(E, title, entry, sig, footer, read = null) {
    const embed = E('#00ff00', title).addFields({ name: 'Label', value: entry.label, inline: true }, { name: 'ID', value: `${entry.id}`, inline: true }, { name: 'Hash', value: `\`${sig.dhash}\` / \`${sig.phash}\``, inline: false }).setFooter({ text: footer });
    embed.addFields({ name: 'Text read from the image', value: describeRead(read === 'off' ? null : read, { off: read === 'off' }), inline: false });
    if (sig.flat) embed.addFields({ name: '⚠️ Low detail', value: 'This image has very little detail (mostly flat colour), so its hash is weak. It will only match near-exact copies. A screenshot with more visible content works much better.' });
    return embed;
}

async function runGlobalHashes(ctx) {
    const { interaction, E, reply } = ctx;
    if (interaction.user.id !== OWNER_ID) return reply('❌ This command is restricted to the bot owner.');
    const sub = interaction.options.getSubcommand();
    if (sub === 'view') {
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        const { embeds, components } = await buildGlobalHashesEmbed();
        await interaction.editReply({ embeds, components });
    } else if (sub === 'add') {
        const att = interaction.options.getAttachment('image'), label = interaction.options.getString('label').slice(0,100).replace(/[\x00-\x1F\x7F]/g,'');
        if (!att.contentType?.startsWith('image/') && !/\.(png|jpg|jpeg|gif|webp)$/i.test(att.name ?? '')) return reply('❌ Please attach an image file (PNG, JPG, GIF, or WebP).');
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        let buffer; try { buffer = await fetchImageBuffer(att.url); } catch (e) { return reply(`❌ Failed to download image: ${e.message}`); }
        let sig; try { sig = await computeSignature(buffer); } catch (e) { return reply(`❌ Failed to process image: ${e.message}`); }
        const details = await readDetails(buffer).catch(() => null), ocr = details?.usable ? details.norm : null; // the words in the image, so cropped copies match too
        // An old dHash-only entry that this image matches almost exactly is upgraded in place with a full signature.
        const dup = findMatch(sig, await getGlobalScamHashes(), { threshold: SCAM_GLOBAL_THRESHOLD, legacyMax: 2 });
        if (dup?.legacy) { const up = await upgradeGlobalScamHash(dup.entry.id, sig, ocr); if (up) return reply({ embeds: [signatureEmbed(E, 'Global Scam Image Upgraded', up, sig, 'The old entry now has a full signature, so it is checked far more strictly', details)] }); }
        else if (dup) {
            if (ocr && !dup.entry.ocr) { const up = await setGlobalScamOcr(dup.entry.id, ocr); if (up) return reply({ embeds: [signatureEmbed(E, 'Text Added To Global Entry', up, sig, 'This entry now also recognises cropped copies by their text', details)] }); }
            return reply(`❌ Already registered (or similar to) **${dup.entry.label}** (ID: \`${dup.entry.id}\`).`);
        }
        const entry = await addGlobalScamHash(sig, label, interaction.user.tag, ocr);
        if (interaction.guild) logChange(interaction.guild, interaction.guild.id, interaction.user, 'Global scam images', `Global scam image added: ${label} (ID ${entry.id}).`);
        await reply({ embeds: [signatureEmbed(E, 'Global Scam Image Registered', entry, sig, 'Any similar image posted in any server will now be auto-removed and timed out', details)] });
    }
}

async function runScam(ctx) {
    const { interaction, guildId, E, reply } = ctx;
    const sub = interaction.options.getSubcommand();
    if (sub === 'add') {
        const att = interaction.options.getAttachment('image'), label = interaction.options.getString('label').slice(0,100).replace(/[\x00-\x1F\x7F]/g,'');
        if (!att.contentType?.startsWith('image/') && !/\.(png|jpg|jpeg|gif|webp)$/i.test(att.name ?? '')) return reply('❌ Please attach an image file (PNG, JPG, GIF, or WebP).');
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        let buffer; try { buffer = await fetchImageBuffer(att.url); } catch (e) { return reply(`❌ Failed to download image: ${e.message}`); }
        let sig; try { sig = await computeSignature(buffer); } catch (e) { return reply(`❌ Failed to process image: ${e.message}`); }
        const existing = await getScamHashes(guildId), spc = await getScamProtConfig(guildId);
        const details = spc.ocr === false ? 'off' : await readDetails(buffer).catch(() => null), ocr = details?.usable ? details.norm : null; // the words in the image, so cropped copies match too
        // An old dHash-only entry that this image matches almost exactly is upgraded in place with a full signature.
        const dup = findMatch(sig, existing, { threshold: spc.threshold, legacyMax: 2 });
        if (dup && !dup.legacy) {
            // Already registered. An entry added before text reading existed gets its text now, from this fresh copy.
            if (ocr && !dup.entry.ocr) { const up = await setScamOcr(guildId, dup.entry.id, ocr); if (up) { logChange(interaction.guild, guildId, interaction.user, 'Scam images', `Text added to scam image ${up.label} (ID ${up.id}).`); return reply({ embeds: [signatureEmbed(E, 'Text Added To Existing Entry', up, sig, 'This entry now also recognises cropped copies by their text', details)] }); } }
            return reply(`❌ Already registered (or similar to) **${dup.entry.label}** (ID: \`${dup.entry.id}\`).`);
        }
        const up = dup ? await upgradeScamHash(guildId, dup.entry.id, sig, ocr) : null;
        const entry = up ?? await addScamHash(guildId, sig, label, interaction.user.tag, ocr);
        logChange(interaction.guild, guildId, interaction.user, 'Scam images', `Scam image ${up ? 'upgraded' : 'added'}: ${entry.label} (ID ${entry.id}).`);
        const addEmbed = signatureEmbed(E, up ? 'Scam Image Upgraded' : 'Scam Image Registered', entry, sig, up ? 'The old entry now has a full signature, so it is checked far more strictly' : 'Any similar image posted in this server will now be actioned', details);
        const addWarnField = mentionEveryoneWarningField(interaction.guild); if (addWarnField) addEmbed.addFields(addWarnField);
        await reply({ embeds: [addEmbed] });
    } else if (sub === 'list') {
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        const { embeds, components } = await buildScamListEmbed(guildId);
        await interaction.editReply({ embeds, components });
    } else if (sub === 'config') {
        const enabled = interaction.options.getBoolean('enabled'), del = interaction.options.getBoolean('delete'), toStr = interaction.options.getString('timeout'), thresh = interaction.options.getInteger('threshold'), ocrOpt = interaction.options.getBoolean('ocr');
        const cfg = await getConfig(guildId); cfg.scamProt ??= {};
        if (ocrOpt !== null) cfg.scamProt.ocr = ocrOpt;
        if (enabled !== null) cfg.scamProt.enabled = enabled;
        if (del !== null) cfg.scamProt.deleteMsg = del;
        if (thresh !== null) cfg.scamProt.threshold = thresh;
        if (toStr !== null) {
            if (toStr.toLowerCase() === 'none') { cfg.scamProt.timeoutMs = null; cfg.scamProt.timeoutDisplay = 'None'; }
            else { const dur = parseDuration(toStr); if (!dur || dur.isForever) return reply('❌ Invalid timeout.'); if (dur.totalMs > MAX_TIMEOUT_MS) return reply('❌ Timeouts cannot exceed 28 days.'); cfg.scamProt.timeoutMs = dur.totalMs; cfg.scamProt.timeoutDisplay = formatDuration(dur.days, dur.hours, dur.minutes, dur.seconds); }
        }
        saveConfig(guildId, cfg); logChange(interaction.guild, guildId, interaction.user, 'Scam protection', interaction.options.data[0]?.options?.map(o => `${o.name}: ${o.value}`).join(', ') || 'no options');
        const spc = await getScamProtConfig(guildId);
        const cfgEmbed = E('#5865F2','Scam Protection Config').addFields({ name: 'Detection', value: spc.enabled?'Enabled':'Disabled', inline: true }, { name: 'Delete Messages', value: spc.deleteMsg?'Yes':'No', inline: true }, { name: 'Timeout', value: spc.timeoutMs?spc.timeoutDisplay:'None', inline: true }, { name: 'Threshold', value: `${spc.threshold}`, inline: true });
        cfgEmbed.addFields({ name: 'Text matching (OCR)', value: spc.ocr === false ? 'Off' : 'On. Cropped copies are recognised by their text.', inline: true });
        const cfgWarnField = mentionEveryoneWarningField(interaction.guild); if (cfgWarnField) cfgEmbed.addFields(cfgWarnField);
        await reply({ embeds: [cfgEmbed], flags: [MessageFlags.Ephemeral] });
    }
}

module.exports = { runGlobalHashes, runScam };
