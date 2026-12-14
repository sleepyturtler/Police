// Every scam image that matches is sent to the bot owner by DM, so the owner can see what is being caught (and spot false
// positives or new variants worth adding to the global list). One match is one DM: the image itself, plus where it came
// from, which registered entry it matched and how, and what was done about it.
//
// Matches wait in a short queue and go out one every SCAM_FORWARD_INTERVAL_MS, so a burst of matches cannot hit Discord's DM
// limits. The queue is bounded in both count and image bytes (the host has 512 MB): beyond the byte limit the image goes
// as a link instead of a file, beyond the count the oldest waiting match is dropped. Nothing here can throw or slow detection.
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const { client } = require('../client');
const { SCAM_FORWARD_ENABLED, SCAM_FORWARD_FILE_MAX_BYTES, SCAM_FORWARD_INTERVAL_MS, SCAM_FORWARD_QUEUE_MAX, SCAM_FORWARD_QUEUE_MAX_BYTES, SCAM_FORWARD_USER_ID } = require('../constants');

const queue = []; let queuedBytes = 0, draining = null, warnedClosed = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clip = (s, n) => String(s).slice(0, n);

// "Full image, 3 bits different", "Cropped region, 5 bits different", "Text in the image (OCR), 87% of the words match".
function describeHow({ via, distance, textScore }) {
    if (via === 'text') return `Text in the image (OCR), ${Math.round((textScore ?? 0) * 100)}% of the words match`;
    return `${via === 'cropped region' ? 'Cropped region' : 'Full image'}, ${distance === 0 ? 'identical hash' : `${distance} bit${distance === 1 ? '' : 's'} different`}`;
}

function buildEmbed({ message, att, entry, isGlobal, via, distance, textScore, wasDeleted, timedOut, timeoutDisplay }, fileName) {
    const guild = message.guild, ch = message.channel;
    const e = new EmbedBuilder().setColor('#ff0000').setTitle(`\u{1F6A8} Scam image matched${isGlobal ? ' (global list)' : ''}`).setTimestamp()
        .addFields(
            { name: 'Server', value: clip(`${guild.name} (${guild.id})`, 1000), inline: true },
            { name: 'Channel', value: clip(`#${ch.name ?? '?'} (${ch.id})`, 1000), inline: true },
            { name: 'User', value: clip(`${message.author.tag} (${message.author.id})`, 1000), inline: true },
            { name: 'Matched', value: clip(`${entry.label} (${isGlobal ? 'global' : 'server'} entry ${entry.id})`, 1000), inline: true },
            { name: 'How', value: clip(describeHow({ via, distance, textScore }), 1000), inline: true },
            { name: 'Action', value: `${wasDeleted ? 'Message deleted' : 'Message kept'}${timedOut ? `, timed out ${timeoutDisplay ?? ''}`.trimEnd() : ''}`, inline: true })
        .setFooter({ text: `Message ${message.id}` });
    if (fileName) e.setImage(`attachment://${fileName}`); else if (att?.url) e.addFields({ name: 'Image', value: clip(att.url, 1000) }).setImage(att.url);
    return e;
}

async function drain() {
    while (queue.length) {
        const item = queue.shift(); queuedBytes -= item.bytes;
        try {
            const user = await client.users.fetch(SCAM_FORWARD_USER_ID);
            await user.send({ embeds: [item.embed], files: item.file ? [item.file] : [], allowedMentions: { parse: [] } });
        } catch (e) {
            if (e?.code === 50007) { if (!warnedClosed) { warnedClosed = true; console.error('scam forward: the owner has DMs closed, so matched images cannot be sent'); } }
            else console.error('scam forward failed:', e?.message ?? e);
        }
        if (queue.length) await sleep(SCAM_FORWARD_INTERVAL_MS);
    }
}

// Queues one matched image for the owner. `m` is { message, att, buffer, entry, isGlobal, via, distance, textScore, wasDeleted,
// timedOut, timeoutDisplay }. Returns at once; never throws.
function forwardToOwner(m) {
    try {
        if (!SCAM_FORWARD_ENABLED) return false;
        const size = m.buffer?.length ?? 0, asFile = size > 0 && size <= SCAM_FORWARD_FILE_MAX_BYTES && queuedBytes + size <= SCAM_FORWARD_QUEUE_MAX_BYTES;
        const ext = (/\.(png|jpe?g|gif|webp)$/i.exec(m.att?.name ?? '') ?? ['.png'])[0].toLowerCase(), fileName = `scam-${m.message.id}${ext}`;
        const item = { embed: buildEmbed(m, asFile ? fileName : null), file: asFile ? new AttachmentBuilder(m.buffer, { name: fileName }) : null, bytes: asFile ? size : 0 };
        while (queue.length >= SCAM_FORWARD_QUEUE_MAX) { const old = queue.shift(); queuedBytes -= old.bytes; console.error('scam forward: queue full, dropped the oldest waiting match'); }
        queue.push(item); queuedBytes += item.bytes;
        if (!draining) draining = drain().finally(() => { draining = null; });
        return true;
    } catch (e) { console.error('scam forward:', e?.message ?? e); return false; }
}

// Resolves when everything queued has been sent (used by tests).
const flush = async () => { while (draining) await draining; };

module.exports = { buildEmbed, describeHow, flush, forwardToOwner, queue };
