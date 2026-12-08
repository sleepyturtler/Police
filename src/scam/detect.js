// Message listener that matches posted images against registered scam hashes.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { cmd } = require('../mentions');
const { client } = require('../client');
const { MAX_SCAM_IMAGE_BYTES, SCAM_GLOBAL_THRESHOLD, SCAM_OCR_ENABLED } = require('../constants');
const { isStingChannel } = require('../honeypot/config');
const { getGlobalScamHashes, getScamHashes, getScamProtConfig, pendingNearMatches } = require('./store');
const { generateCropSignatures, getImageDimensions, getImageInfo } = require('./hashing');
const { findMatch } = require('./match');
const { extractText } = require('./ocr');
const { forwardToOwner } = require('./review');
const { findTextMatch } = require('./text');
const { addHistory, getConfig, saveActiveTimeout } = require('../db');
const { logMod } = require('../helpers');

// ── Scam detection ─────────────────────────────────────────────────────────
client.on('messageCreate', async message => {
    if (!message.guild || message.author.bot) return;
    if (await isStingChannel(message.guild.id, message.channel.id)) return; // the sting channel has its own handler
    const attachments = [...message.attachments.values()].filter(a => (/\.(png|jpg|jpeg|gif|webp)$/i.test(a.name ?? '') || a.contentType?.startsWith('image/')) && a.size <= MAX_SCAM_IMAGE_BYTES);
    if (!attachments.length) return;
    const guildId = message.guild.id, spc = await getScamProtConfig(guildId);
    if (!spc.enabled) return;
    const hashes = await getScamHashes(guildId), globalHashes = await getGlobalScamHashes();
    if (!hashes.length && !globalHashes.length) return;
    const botMember = message.guild.members.me;
    const canTimeout = botMember.permissions.has(PermissionFlagsBits.ModerateMembers);
    for (const att of attachments) {
        let buffer, imgHash, sig; try { ({ buffer, hash: imgHash, sig } = await getImageInfo(att)); } catch (e) { console.error('scam: fetch/hash failed:', e.message); continue; }
        // Stage 1 and 2 (hash filter, then thumbnail/aspect verification) happen inside findMatch.
        let found = findMatch(sig, globalHashes, { threshold: SCAM_GLOBAL_THRESHOLD }), isGlobal = !!found, matchedVia = 'full image';
        if (!found) found = findMatch(sig, hashes, { threshold: spc.threshold });
        if (!found && !sig.flat) {
            // The full image did not match, so it may be a re-framed version of a registered scam: check a few
            // edge-trimmed regions, under stricter limits than a full-image match.
            const crops = await generateCropSignatures(buffer).catch(() => []);
            for (const crop of crops) {
                found = findMatch(crop, globalHashes, { threshold: SCAM_GLOBAL_THRESHOLD, crop: true });
                if (found) isGlobal = true; else found = findMatch(crop, hashes, { threshold: spc.threshold, crop: true });
                if (found) { matchedVia = 'cropped region'; break; }
            }
        }
        let textScore = null;
        if (!found && SCAM_OCR_ENABLED && spc.ocr !== false && (hashes.some(h => h.ocr) || globalHashes.some(h => h.ocr))) {
            // Still no match: a crop can look nothing like the registered image yet carry the same words. Read this image's text
            // (skipped when the reader is busy) and compare it with the text stored for registered images.
            const text = await extractText(buffer, imgHash);
            if (text) {
                found = findTextMatch(text, globalHashes); if (found) isGlobal = true; else found = findTextMatch(text, hashes);
                if (found) { matchedVia = 'text'; textScore = found.score; found.distance = null; }
            }
        }
        if (!found) continue;
        const match = found.entry, matchDistance = found.distance, activeThreshold = isGlobal ? SCAM_GLOBAL_THRESHOLD : spc.threshold;
        const viaLabel = matchedVia === 'text' ? 'Text in the image (OCR)' : matchedVia === 'full image' ? 'Full image' : 'Cropped region';
        console.log(`🚨 ${isGlobal ? '[GLOBAL] ' : ''}Scam: ${message.author.tag} in ${guildId} ("${match.label}")`);
        const cfg2 = await getConfig(guildId);
        const shouldDelete = isGlobal ? true : spc.deleteMsg, shouldTimeout = isGlobal ? true : !!spc.timeoutMs;
        const timeoutMs = isGlobal ? (spc.timeoutMs ?? 5 * 60 * 1000) : spc.timeoutMs, timeoutDisplay = isGlobal ? (spc.timeoutDisplay ?? '5m') : spc.timeoutDisplay;
        const canDelete = shouldDelete && botMember.permissionsIn(message.channel).has(PermissionFlagsBits.ManageMessages);
        if (shouldDelete) { if (canDelete) message.delete().catch(e => console.error('scam: delete failed:', e.message)); else console.error(`scam: cannot delete in ${message.channel.id} — missing ManageMessages`); }
        let timedOut = false;
        if (shouldTimeout && timeoutMs && canTimeout) {
            const member = message.guild.members.cache.get(message.author.id) ?? await message.guild.members.fetch(message.author.id).catch(() => null);
            if (member && !member.permissions.has(PermissionFlagsBits.Administrator)) {
                timedOut = await member.timeout(timeoutMs, `${isGlobal ? '[Global] ' : ''}Scam: ${match.label}`).then(() => true).catch(() => false);
                if (timedOut) saveActiveTimeout(guildId, message.author.id, { guildId, userId: message.author.id, userTag: message.author.tag, reason: `${isGlobal ? '[Global] ' : ''}Scam: ${match.label}`, issuedBy: client.user.tag, issuedAt: Date.now(), expiresAt: Date.now() + timeoutMs, durationDisplay: timeoutDisplay });
            }
        }
        const E2 = (c, t) => new EmbedBuilder().setColor(c).setTitle(t).setTimestamp();
        const wasDeleted = shouldDelete && canDelete;
        forwardToOwner({ message, att, buffer, entry: match, isGlobal, via: matchedVia, distance: matchDistance, textScore, wasDeleted, timedOut, timeoutDisplay }); // a copy of every match goes to the bot owner
        const detectedEmbed = E2('#ff0000','Scam Image Detected').setDescription(wasDeleted ? `${message.author}'s message was removed — it matched a known scam image.` : `${message.author}'s message in ${message.channel} matched a known scam image but **was not deleted** (missing permissions or delete disabled).`).addFields({ name: 'Matched', value: match.label, inline: true }, ...(timedOut ? [{ name: 'Consequence', value: `Timed out for ${timeoutDisplay}`, inline: true }] : []));
        if (wasDeleted) message.channel.send({ embeds: [detectedEmbed] }).catch(() => {});
        else logMod(message.guild, guildId, detectedEmbed);
        if (cfg2.warnDm !== false) message.author.send({ embeds: [E2('#ff0000','Your message was removed').setDescription(`A message you sent in **${message.guild.name}** was detected as a known scam image and removed.`).addFields({ name: 'Matched Pattern', value: match.label, inline: true }, ...(timedOut ? [{ name: 'Consequence', value: `You have been timed out for ${timeoutDisplay}`, inline: true }] : [])).setFooter({ text: 'If you believe this is a mistake, contact a moderator' })] }).catch(() => {});
        {
            // Through logMod like every other entry, so a failing log channel is reported and can never stop the history entry below.
            await logMod(message.guild, guildId, E2('#ff0000',`Scam Image Auto-Removed${isGlobal ? ' (Global)' : ''}`).addFields({ name: 'User', value: `${message.author} (${message.author.tag})`, inline: true }, { name: 'Channel', value: `${message.channel}`, inline: true }, { name: 'Matched', value: `${match.label}${isGlobal ? ' *(global)*' : ''}`, inline: true }, ...(timedOut ? [{ name: 'Timeout', value: timeoutDisplay, inline: true }] : []), { name: 'Message Deleted', value: wasDeleted ? 'Yes' : shouldDelete ? 'No (missing ManageMessages)' : 'No', inline: true }, { name: 'Match Distance', value: matchedVia === 'text' ? 'n/a (matched by text)' : matchDistance === 0 ? 'Exact' : `${matchDistance} bit${matchDistance !== 1 ? 's' : ''} different`, inline: true }, { name: 'Match Type', value: viaLabel, inline: true }, { name: 'Verification', value: matchedVia === 'text' ? `${Math.round(textScore * 100)}% of the shorter text was found in the longer one` : found.legacy ? `Old-format hash only (re-add this image with ${cmd('scam add')} to upgrade it)` : `pHash ${found.phashDistance} bit${found.phashDistance !== 1 ? 's' : ''}, shape correlation ${Math.round(found.correlation * 100)}%`, inline: false }));
            if (matchDistance > 0 || matchedVia !== 'full image') {
                const incomingDim = await getImageDimensions(buffer);
                const incomingRatio = incomingDim ? (incomingDim.width / incomingDim.height).toFixed(3) : 'unknown';
                const dimsField = incomingDim ? `${incomingDim.width}×${incomingDim.height} (ratio ${incomingRatio})` : 'unknown';
                const pendingId = `${message.id}_${att.id}`;
                pendingNearMatches.set(pendingId, { hash: imgHash, sig, label: match.label, attUrl: att.url, dims: incomingDim });
                setTimeout(() => pendingNearMatches.delete(pendingId), 30 * 60 * 1000); // 30 min
                const reviewEmbed = E2('#ff0000','⚠️ Near-Match — Please Review')
                    .setDescription(`This image was **similar but not identical** to the registered scam hash for **${match.label}**${matchedVia === 'cropped region' ? ' (matched via a cropped sub-region, not the full image)' : matchedVia === 'text' ? ' (matched by the text in the image, not by how it looks)' : ''}.\nIf this is a false positive, use ${cmd('scam list')} to remove it or adjust the threshold with ${cmd('scam config')}.\nIf it's a cropped/edited variant of a real scam, use the buttons below to register this exact image as a new hash.`)
                    .setImage(att.url)
                    .addFields(
                        { name: 'Similarity', value: matchedVia === 'text' ? `${Math.round(textScore * 100)}% of the text matches` : `${matchDistance} bit${matchDistance !== 1 ? 's' : ''} different (threshold: ${activeThreshold})`, inline: true },
                        { name: 'Dimensions', value: dimsField, inline: true },
                        { name: 'Match Type', value: viaLabel, inline: true }
                    );
                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`nearmatch_addserver_${pendingId}`).setLabel('Add to Server Scams').setStyle(ButtonStyle.Primary),
                    new ButtonBuilder().setCustomId(`nearmatch_addglobal_${pendingId}`).setLabel('Add to Global Scams').setStyle(ButtonStyle.Danger)
                );
                await logMod(message.guild, guildId, reviewEmbed, { components: [row] });
            }
        }
        addHistory(guildId, message.author.id, { guildId, userId: message.author.id, userTag: message.author.tag, type: 'scam_remove', reason: `Scam: ${match.label}`, issuedBy: client.user.tag, issuedAt: Date.now() });
        break;
    }
});
