// Scam registry buttons, menus and near-match review.
const { MessageFlags } = require('discord.js');
const { cmd } = require('../mentions');
const { OWNER_ID } = require('../constants');
const { addGlobalScamHash, addScamHash, clearGlobalScamHashCache, getGlobalScamHashes, getScamHashes, pendingNearMatches, removeGlobalScamHash, removeScamHash, scamHashCache } = require('../scam/store');
const { buildGlobalHashesEmbed, buildScamListEmbed, customIdMatches } = require('../ui/embeds');
const { hasCommandPermission, logChange } = require('../helpers');
const { findMatch } = require('../scam/match');
const { fetchImageBuffer } = require('../scam/hashing');
const { readDetails } = require('../scam/ocr');
const { describeRead } = require('../scam/text');

function matches(interaction) {
    const id = interaction.customId;
    if (interaction.isStringSelectMenu()) return id === 'globalhashes_remove' || id.startsWith('scamlist_remove_');
    if (interaction.isButton()) return id.startsWith('nearmatch_addserver_') || id.startsWith('nearmatch_addglobal_') || id.startsWith('scamlist_refresh_') || id === 'globalhashes_refresh';
    return false;
}

async function handle(interaction) {
    if (interaction.isStringSelectMenu() && interaction.customId === 'globalhashes_remove') {
        if (interaction.user.id !== OWNER_ID) return interaction.reply({ content: '❌ Restricted to the bot owner.', flags: [MessageFlags.Ephemeral] });
        await interaction.deferUpdate();
        await removeGlobalScamHash(parseInt(interaction.values[0]));
        if (interaction.guild) logChange(interaction.guild, interaction.guild.id, interaction.user, 'Global scam images', `Global scam image ${interaction.values[0]} removed.`);
        const { embeds, components } = await buildGlobalHashesEmbed();
        return interaction.editReply({ embeds, components });
    }
    if (interaction.isStringSelectMenu() && customIdMatches(interaction.customId, ['scamlist_remove_'])) {
        if (!await hasCommandPermission(interaction, interaction.guild.id)) return interaction.reply({ content: '❌ No permission.', flags: [MessageFlags.Ephemeral] });
        const { customId, values } = interaction, value = values[0];
        await interaction.deferUpdate();
        if (customId.startsWith('scamlist_remove_')) {
            const guildId = customId.slice(16);
            await removeScamHash(guildId, parseInt(value));
            logChange(interaction.guild, guildId, interaction.user, 'Scam images', `Scam image ${value} removed.`);
            const { embeds, components } = await buildScamListEmbed(guildId);
            return interaction.editReply({ embeds, components });
        }
        return;
    }
    if (interaction.isButton()) {
        const { customId } = interaction;
        if (customId.startsWith('nearmatch_addserver_') || customId.startsWith('nearmatch_addglobal_')) {
            const isGlobalAdd = customId.startsWith('nearmatch_addglobal_');
            if (isGlobalAdd) {
                if (interaction.user.id !== OWNER_ID) return interaction.reply({ content: '❌ Only the bot owner can add to the global scam list.', flags: [MessageFlags.Ephemeral] });
            } else {
                if (!await hasCommandPermission(interaction, interaction.guild.id)) return interaction.reply({ content: '❌ No permission.', flags: [MessageFlags.Ephemeral] });
            }
            const pendingId = customId.slice(20);
            const pending = pendingNearMatches.get(pendingId);
            if (!pending) return interaction.reply({ content: `❌ This review has expired (30 min limit). Use ${cmd('scam add')} with the image manually instead.`, flags: [MessageFlags.Ephemeral] });
            await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
            const label = `${pending.label} (variant)`;
            try {
                // This image already matched an entry, so only block it when it is essentially identical to one.
                // Anything looser is a genuine variant worth registering with its own full signature.
                if (!pending.sig) return interaction.editReply(`❌ This review is from before an update and cannot be added. Use ${cmd('scam add')} with the image instead.`);
                // The words in the image are stored with the new variant, so cropped copies of it match too.
                const details = await fetchImageBuffer(pending.attUrl).then(readDetails).catch(() => null), ocr = details?.usable ? details.norm : null;
                if (isGlobalAdd) {
                    const same = findMatch(pending.sig, await getGlobalScamHashes(), { threshold: 1, legacyMax: 1 });
                    if (same) return interaction.editReply(`❌ Already registered as **${same.entry.label}** (ID: \`${same.entry.id}\`).`);
                    const entry = await addGlobalScamHash(pending.sig, label, interaction.user.tag, ocr);
                    logChange(interaction.guild, interaction.guild.id, interaction.user, 'Global scam images', `Near match added to the global scam list: ${label} (ID ${entry.id}).`);
                    await interaction.editReply(`✅ Added to **global** scam list as "${label}" (ID: \`${entry.id}\`). This image will now be auto-removed in **all servers**.\n\n**Text read from the image:** ${describeRead(details)}`);
                } else {
                    const guildId = interaction.guild.id;
                    const same = findMatch(pending.sig, await getScamHashes(guildId), { threshold: 1, legacyMax: 1 });
                    if (same) return interaction.editReply(`❌ Already registered as **${same.entry.label}** (ID: \`${same.entry.id}\`).`);
                    const entry = await addScamHash(guildId, pending.sig, label, interaction.user.tag, ocr);
                    logChange(interaction.guild, guildId, interaction.user, 'Scam images', `Near match added to this server's scam list: ${label} (ID ${entry.id}).`);
                    await interaction.editReply(`✅ Added to this server's scam list as "${label}" (ID: \`${entry.id}\`).\n\n**Text read from the image:** ${describeRead(details)}`);
                }
                pendingNearMatches.delete(pendingId);
            } catch (e) { console.error('nearmatch add:', e.message); await interaction.editReply('❌ Failed to add hash.'); }
            return;
        }
        if (customId.startsWith('scamlist_refresh_')) {
            if (!await hasCommandPermission(interaction, interaction.guild.id)) return interaction.reply({ content: '❌ No permission.', flags: [MessageFlags.Ephemeral] });
            await interaction.deferUpdate();
            const guildId = customId.slice(17); scamHashCache.delete(guildId);
            const { embeds, components } = await buildScamListEmbed(guildId);
            return interaction.editReply({ embeds, components });
        }
        if (customId === 'globalhashes_refresh') {
            if (interaction.user.id !== OWNER_ID) return interaction.reply({ content: '❌ Restricted to the bot owner.', flags: [MessageFlags.Ephemeral] });
            await interaction.deferUpdate();
            clearGlobalScamHashCache();
            const { embeds, components } = await buildGlobalHashesEmbed();
            return interaction.editReply({ embeds, components });
        }
        return;
    }
}

module.exports = { matches, handle };
