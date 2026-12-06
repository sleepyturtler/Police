// /timeout, /kick and /ban.
const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const { cmd } = require('../mentions');
const { DELETE_MANUAL_BUDGET_MS } = require('../constants');
const { fetchAllBans, formatDuration, logMod, parseDuration, purgeChannels, memberOf } = require('../helpers');
const { buildUnbanList } = require('../ui/embeds');
const { MAX_TIMEOUT_MS } = require('../constants');
const { addHistory, deleteActiveTimeout, saveActiveTimeout } = require('../db');
const { cancelBanExpiry, scheduleBanExpiry } = require('../warnings');

async function runTimeout(ctx) {
    const { interaction, guildId, E, reply } = ctx;
    const sub = interaction.options.getSubcommand(), user = interaction.options.getUser('user'), member = await memberOf(interaction.guild, user.id);
    const reason = (interaction.options.getString('reason') || 'No reason provided').slice(0,512).replace(/[\x00-\x1F\x7F]/g,'');
    if (!member) return reply(`❌ ${user} is not in this server.`);
    const botMember = interaction.guild.members.me;
    if (!botMember.permissions.has(PermissionFlagsBits.ModerateMembers)) return reply('❌ I need the "Moderate Members" permission.');
    if (member.roles.highest.position >= botMember.roles.highest.position) return reply(`❌ Cannot ${sub === 'give' ? 'timeout' : 'remove timeout from'} this user — their role is equal to or above mine.`);
    if (sub === 'give') {
        const dur = parseDuration(interaction.options.getString('duration'));
        if (!dur || dur.isForever) return reply('❌ Invalid duration. Use `m:s`, `h:m:s`, or `d:h:m:s`. Max 28 days.');
        if (dur.totalMs > MAX_TIMEOUT_MS) return reply('❌ Discord timeouts cannot exceed 28 days.');
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        try {
            await member.timeout(dur.totalMs, reason);
            const dd = formatDuration(dur.days, dur.hours, dur.minutes, dur.seconds), exTs = Math.floor((Date.now()+dur.totalMs)/1000);
            saveActiveTimeout(guildId, user.id, { guildId, userId: user.id, userTag: user.tag, reason, issuedBy: interaction.user.tag, issuedAt: Date.now(), expiresAt: Date.now() + dur.totalMs, durationDisplay: dd });
            logMod(interaction.guild, guildId, E('#ff0000','Member Timed Out').addFields({ name: 'User', value: `${user} (${user.tag})`, inline: true }, { name: 'Duration', value: dd, inline: true }, { name: 'Expires', value: `<t:${exTs}:R>`, inline: true }, { name: 'Reason', value: reason }, { name: 'Moderator', value: `${interaction.user}` }));
            user.send({ embeds: [E('#ff0000','You Have Been Timed Out').setDescription(`You were timed out in **${interaction.guild.name}**.`).addFields({ name: 'Duration', value: dd, inline: true }, { name: 'Expires', value: `<t:${exTs}:R>`, inline: true }, { name: 'Reason', value: reason })] }).catch(() => {});
            addHistory(guildId, user.id, { guildId, userId: user.id, userTag: user.tag, type: 'timeout', reason, issuedBy: interaction.user.tag, issuedAt: Date.now(), duration: dd });
            await reply({ embeds: [E('#ff0000','Timeout Applied').addFields({ name: 'User', value: `${user}`, inline: true }, { name: 'Duration', value: dd, inline: true }, { name: 'Expires', value: `<t:${exTs}:R>`, inline: true }, { name: 'Reason', value: reason }, { name: 'Issued by', value: `${interaction.user}` })] });
        } catch (e) { console.error(e); await reply('❌ Failed to apply timeout.'); }
    } else {
        if (!member.communicationDisabledUntilTimestamp || member.communicationDisabledUntilTimestamp < Date.now()) return reply(`❌ ${user} is not currently timed out.`);
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        try {
            await member.timeout(null, reason);
            deleteActiveTimeout(guildId, user.id);
            logMod(interaction.guild, guildId, E('#00ff00','Timeout Removed').addFields({ name: 'User', value: `${user} (${user.tag})`, inline: true }, { name: 'Reason', value: reason }, { name: 'Moderator', value: `${interaction.user}` }));
            addHistory(guildId, user.id, { guildId, userId: user.id, userTag: user.tag, type: 'timeout_remove', reason, issuedBy: interaction.user.tag, issuedAt: Date.now() });
            await reply({ embeds: [E('#00ff00','Timeout Removed').addFields({ name: 'User', value: `${user}`, inline: true }, { name: 'Reason', value: reason }, { name: 'Removed by', value: `${interaction.user}` })] });
        } catch (e) { console.error(e); await reply('❌ Failed to remove timeout.'); }
    }
}

// The optional delete_messages option of /kick and /ban give: how far back to sweep the user's messages. Returns { dur, display } or { error }.
function deleteWindow(interaction) {
    const raw = interaction.options.getString('delete_messages'); if (!raw) return { dur: null, display: null };
    const dur = parseDuration(raw);
    if (!dur || dur.isForever) return { error: '❌ Invalid delete_messages duration. Use `m:s`, `h:m:s`, or `d:h:m:s`.' };
    return { dur, display: formatDuration(dur.days, dur.hours, dur.minutes, dur.seconds) };
}
// Deletes the user's recent messages in every channel I can moderate, within the same time budget as /ban.
async function sweepMessages(guild, userId, dur) {
    const channels = [...guild.channels.cache.values()].filter(c => c.isTextBased() && c.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.ManageMessages));
    const out = await purgeChannels(channels, { userId, since: Date.now() - dur.totalMs, deadline: Date.now() + DELETE_MANUAL_BUDGET_MS });
    return { deleted: out.deleted, incomplete: out.capped.length > 0 || out.skipped.length > 0 || out.errors.length > 0 || out.tooOld > 0 || out.failed > 0 };
}

async function runKick(ctx) {
    const { interaction, guildId, E, reply } = ctx;
    const user = interaction.options.getUser('user');
    // The member cache is capped per server, so a real member can be missing from it: ask Discord before saying they are gone.
    const member = await memberOf(interaction.guild, user.id);
    const reason = interaction.options.getString('reason').slice(0,512).replace(/[\x00-\x1F\x7F]/g,'');
    const win = deleteWindow(interaction); if (win.error) return reply(win.error);
    if (!member) return reply(`❌ ${user} is not in this server.`);
    const botMember = interaction.guild.members.me;
    if (!botMember.permissions.has(PermissionFlagsBits.KickMembers)) return reply('❌ I need the "Kick Members" permission.');
    if (member.roles.highest.position >= botMember.roles.highest.position) return reply('❌ Cannot kick this user — their role is equal to or above mine.');
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
        user.send({ embeds: [E('#ff0000','You have been kicked').setDescription(`You were kicked from **${interaction.guild.name}**.`).addFields({ name: 'Reason', value: reason })] }).catch(() => {});
        await member.kick(reason);
        deleteActiveTimeout(guildId, user.id);
        // The kick has already happened, so a failing sweep must not turn the reply into "Failed to kick user".
        const swept = win.dur ? await sweepMessages(interaction.guild, user.id, win.dur).catch(e => { console.error('kick sweep:', e.message); return { deleted: 0, incomplete: true }; }) : null;
        const deletedText = swept ? `${swept.deleted} msgs in last ${win.display}${swept.incomplete ? ` (some could not be deleted, use ${cmd('messages delete')} to finish)` : ''}` : null;
        addHistory(guildId, user.id, { guildId, userId: user.id, userTag: user.tag, type: 'kick', reason, issuedBy: interaction.user.tag, issuedAt: Date.now() });
        logMod(interaction.guild, guildId, E('#ff0000','Member Kicked').addFields({ name: 'User', value: `${user} (${user.tag})`, inline: true }, { name: 'Moderator', value: `${interaction.user}`, inline: true }, { name: 'Reason', value: reason }, ...(deletedText ? [{ name: 'Messages Deleted', value: deletedText }] : [])));
        await reply({ embeds: [E('#ff0000','Member Kicked').addFields({ name: 'User', value: `${user}`, inline: true }, { name: 'Reason', value: reason }, ...(deletedText ? [{ name: 'Messages Deleted', value: deletedText }] : []), { name: 'Kicked by', value: `${interaction.user}` })] });
    } catch (e) { console.error(e); await reply('❌ Failed to kick user.'); }
}

async function runBan(ctx) {
    const { interaction, guildId, E, reply } = ctx;
    const sub = interaction.options.getSubcommand(), botMember = interaction.guild.members.me;
    if (!botMember.permissions.has(PermissionFlagsBits.BanMembers)) return reply('❌ I need the "Ban Members" permission.');
    if (sub === 'give') {
        const user = interaction.options.getUser('user'), member = await memberOf(interaction.guild, user.id);
        const reason = interaction.options.getString('reason').slice(0,512).replace(/[\x00-\x1F\x7F]/g,''), deleteDays = interaction.options.getInteger('delete_days') ?? 0;
        const durationStr = interaction.options.getString('duration'), dur = durationStr ? parseDuration(durationStr) : null;
        const win = deleteWindow(interaction); // the same optional delete_messages sweep as /kick
        if (durationStr && (!dur || dur.isForever)) return reply('❌ Invalid duration. Omit for permanent ban.');
        if (win.error) return reply(win.error);
        if (member && member.roles.highest.position >= botMember.roles.highest.position) return reply('❌ Cannot ban this user — their role is equal to or above mine.');
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        try {
            const dd = dur ? formatDuration(dur.days, dur.hours, dur.minutes, dur.seconds) : null, expiresAt = dur ? Date.now() + dur.totalMs : null, exTs = expiresAt ? Math.floor(expiresAt / 1000) : null;
            if (member) user.send({ embeds: [E('#ff0000','You have been banned').setDescription(`You were banned from **${interaction.guild.name}**.`).addFields({ name: 'Reason', value: reason }, ...(dd ? [{ name: 'Duration', value: dd, inline: true }, { name: 'Expires', value: `<t:${exTs}:R>`, inline: true }] : []))] }).catch(() => {});
            await interaction.guild.members.ban(user, { reason, deleteMessageSeconds: deleteDays * 86400 });
            deleteActiveTimeout(guildId, user.id);
            addHistory(guildId, user.id, { guildId, userId: user.id, userTag: user.tag, type: 'ban', reason, issuedBy: interaction.user.tag, issuedAt: Date.now(), deleteDays, expiresAt });
            // A new ban replaces any unban still pending from an older ban, or that old timer would lift this one early.
            if (expiresAt) scheduleBanExpiry(guildId, user.id, user.tag, expiresAt, reason); else cancelBanExpiry(guildId, user.id);
            // Time-based message deletion across all channels
            let deletedMsgCount = 0, delIncomplete = false;
            if (win.dur) {
                // The same sweep as /kick: one function, so the two commands cannot count or report differently again.
                const swept = await sweepMessages(interaction.guild, user.id, win.dur).catch(e => { console.error('ban sweep:', e.message); return { deleted: 0, incomplete: true }; });
                deletedMsgCount = swept.deleted; delIncomplete = swept.incomplete;
            }
            const delDisplay = win.display;
            logMod(interaction.guild, guildId, E('#ff0000','Member Banned').addFields({ name: 'User', value: `${user} (${user.tag})`, inline: true }, { name: 'Moderator', value: `${interaction.user}`, inline: true }, { name: 'Duration', value: dd || 'Permanent', inline: true }, ...(exTs ? [{ name: 'Expires', value: `<t:${exTs}:R>`, inline: true }] : []), { name: 'Messages Deleted', value: deleteDays ? `${deleteDays} day(s) via Discord` : delDisplay ? `${deletedMsgCount} msgs in last ${delDisplay}${delIncomplete ? ` (incomplete, run ${cmd('messages purge')})` : ''}` : 'None', inline: true }, { name: 'Reason', value: reason }));
            await reply({ embeds: [E('#ff0000','Member Banned').addFields({ name: 'User', value: `${user}`, inline: true }, { name: 'Duration', value: dd || 'Permanent', inline: true }, ...(exTs ? [{ name: 'Expires', value: `<t:${exTs}:R>`, inline: true }] : []), { name: 'Messages Deleted', value: deleteDays ? `${deleteDays} day(s) via Discord` : delDisplay ? `${deletedMsgCount} msgs in last ${delDisplay}${delIncomplete ? ` (incomplete, run ${cmd('messages purge')})` : ''}` : 'None', inline: true }, { name: 'Reason', value: reason }, { name: 'Banned by', value: `${interaction.user}` })] });
        } catch (e) { console.error(e); await reply('❌ Failed to ban user.'); }
    } else {
        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
        const list = await fetchAllBans(interaction.guild).catch(() => null);
        if (!list || !list.length) return reply('📋 There are no banned users in this server.');
        const { embeds, components } = buildUnbanList(list, guildId, 0); // up to 4 dropdowns per page, with page buttons beyond 100 users
        await interaction.editReply({ embeds, components });
    }
}

module.exports = { runBan, runKick, runTimeout };
