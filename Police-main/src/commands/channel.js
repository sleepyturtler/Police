// /channel clear, /channel lock and /channel unlock. The work is done in channels.js; this file handles the options,
// the confirmation step for clear, the notices posted in the channel, and the mod log.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { cmd } = require('../mentions');
const C = require('../channels');
const { FLOW_TTL_MS } = require('../constants');
const { getConfig } = require('../db');
const { hasCommandPermission, logMod } = require('../helpers');
const { getStingConfig } = require('../honeypot/config');

const EPH = [MessageFlags.Ephemeral], RED = '#ff0000', GREEN = '#00ff00', BLUE = '#5865F2';
const emb = (color, title) => new EmbedBuilder().setColor(color).setTitle(title).setTimestamp();
const flows = new Map(); // pending /channel clear confirmations: flowId -> { modId, guildId, channelId, archive, reason, at }
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

const forget = () => { const now = Date.now(); for (const [k, f] of flows) if (now - f.at > FLOW_TTL_MS) flows.delete(k); };
const who = (guild, cfg) => (cfg.accessRoleId && guild.roles.cache.has(cfg.accessRoleId) ? `<@&${cfg.accessRoleId}> and administrators` : 'administrators');

async function runChannel(ctx) {
    const { interaction, guildId, reply } = ctx, guild = interaction.guild, sub = interaction.options.getSubcommand();
    const target = interaction.options.getChannel('channel') ?? interaction.channel, reason = (interaction.options.getString('reason') ?? '').replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 300);
    if (!target || !('permissionOverwrites' in target)) return reply('❌ That is not a channel I can change.');

    if (sub === 'lock' || sub === 'unlock') {
        await interaction.deferReply({ flags: EPH });
        const by = interaction.user.tag, locking = sub === 'lock';
        let r; try { r = locking ? await C.lockChannel(target, { by, reason }) : await C.unlockChannel(target, { by }); } catch (e) { console.error(`channel ${sub}:`, e.message); return reply(`❌ Could not ${sub} the channel: ${e.message}`); }
        if (r.error) return reply(`❌ ${r.error}`);
        const cfg = await getConfig(guildId), who_ = who(guild, cfg);
        // The notice in the channel itself. A lock always leaves the bot able to write, so this works even when the channel was just locked.
        target.send({ embeds: [emb(locking ? RED : GREEN, locking ? '🔒 Channel locked' : '🔓 Channel unlocked').setDescription(locking ? `Only ${who_} can send messages here right now.${reason ? `\n\n**Reason:** ${reason}` : ''}` : 'Everyone who could write here before can write again.')] }).catch(() => {});
        logMod(guild, guildId, emb(locking ? RED : GREEN, locking ? 'Channel Locked' : 'Channel Unlocked').addFields({ name: 'Channel', value: `${target}`, inline: true }, { name: 'Moderator', value: `${interaction.user}`, inline: true }, ...(locking ? [{ name: 'Who can write', value: who_ }] : []), ...(reason ? [{ name: 'Reason', value: reason }] : [])));
        return reply(locking ? `🔒 ${target} is locked. Only ${who_} can send messages there. Use ${cmd('channel unlock')} to open it again.` : `🔓 ${target} is unlocked and its earlier permissions are back.${r.record ? '' : ' (There was no saved record, so I only removed the lock\'s own changes.)'}`);
    }

    // clear: show exactly what will happen first, then wait for a button
    const archive = !!interaction.options.getBoolean('archive'), why = C.clearBlocker(target);
    if (why) return reply(`❌ ${why}`);
    const bot = guild.members.me;
    if (!bot.permissions.has(PermissionFlagsBits.ManageChannels)) return reply('❌ I need the "Manage Channels" permission to recreate a channel. Give it to me and try again.');
    const st = await getStingConfig(guildId), cfg = await getConfig(guildId), cats = [];
    if (st.channelId === target.id) cats.push('the Sting Operation channel (I will point it at the new channel and post the warning again)');
    if (cfg.logChannelId === target.id) cats.push('the mod-log channel (I will point it at the new channel)');
    if (guild.systemChannelId === target.id) cats.push('the system messages channel');
    if (C.lockedRecord(cfg, target.id)) cats.push('locked (the new channel will be locked the same way)');
    const e = emb(RED, '🧹 Clear channel?').setDescription(`This recreates ${target} with the **same settings** (name, topic, slowmode, category, position, permissions${target.type === 15 ? ', tags and layout' : ''}) and an empty history.`)
        .addFields({ name: archive ? 'The old channel' : 'The old channel will be deleted', value: archive ? `Kept, renamed **archived-${target.name}**, locked read-only and moved to the **Archived** category. Its messages, pins, threads, webhooks and invites stay with it.` : 'All of its messages, pins, threads, webhooks and invite links are **permanently deleted**. This cannot be undone. Use `archive:true` to keep them.' },
            ...(cats.length ? [{ name: 'This channel is also', value: cats.map(c => `\u2022 ${c}`).join('\n') }] : []), ...(reason ? [{ name: 'Reason', value: reason }] : []));
    forget(); if (flows.size > 200) flows.clear();
    flows.set(interaction.id, { modId: interaction.user.id, guildId, channelId: target.id, archive, reason, at: Date.now() });
    return reply({ embeds: [e], components: [new ActionRowBuilder().addComponents(btn(`ch:${interaction.id}:go`, archive ? 'Clear and archive' : 'Clear and delete', ButtonStyle.Danger), btn(`ch:${interaction.id}:cancel`, 'Cancel', ButtonStyle.Secondary))], flags: EPH });
}

// The buttons on the clear confirmation (customId ch:<flowId>:go|cancel). Only the moderator who ran the command can use them, once.
async function handleChannelClick(interaction) {
    const [, flowId, action] = interaction.customId.split(':'), flow = flows.get(flowId), guild = interaction.guild;
    const stop = text => interaction.update({ embeds: [emb(BLUE, 'Channel clear').setDescription(text)], components: [] });
    if (!flow || Date.now() - flow.at > FLOW_TTL_MS) { flows.delete(flowId); return stop(`This confirmation expired. Run ${cmd('channel clear')} again.`); }
    if (!guild || guild.id !== flow.guildId || interaction.user.id !== flow.modId) return interaction.reply({ content: '❌ This is not your confirmation.', flags: EPH });
    if (!await hasCommandPermission(interaction, flow.guildId)) return interaction.reply({ content: '❌ No permission.', flags: EPH });
    flows.delete(flowId);
    if (action === 'cancel') return stop('Cancelled. Nothing was changed.');
    const channel = guild.channels.cache.get(flow.channelId); if (!channel) return stop('That channel no longer exists.');
    await interaction.update({ embeds: [emb(BLUE, '🧹 Clearing\u2026').setDescription('Recreating the channel. This takes a few seconds.')], components: [] });
    let r; try { r = await C.clearChannel(channel, { by: interaction.user.tag, archive: flow.archive, reason: flow.reason }); } catch (e) { console.error('channel clear:', e); return interaction.editReply({ embeds: [emb(RED, 'Clear failed').setDescription(`Something went wrong: ${e.message}`)], components: [] }); }
    if (r.error) return interaction.editReply({ embeds: [emb(RED, 'Clear failed').setDescription(r.error)], components: [] });
    if (r.archived) r.channel.send({ embeds: [emb(BLUE, '🧹 Channel cleared').setDescription(`The previous history was archived in ${channel}.`)] }).catch(() => {});
    const fields = [{ name: 'New channel', value: `${r.channel}`, inline: true }, { name: 'Old channel', value: r.archived ? `Archived: ${channel} (in ${r.category.name})` : 'Deleted', inline: true }];
    logMod(guild, flow.guildId, emb(RED, 'Channel Cleared').addFields(...fields, { name: 'Moderator', value: `${interaction.user}`, inline: true }, ...(flow.reason ? [{ name: 'Reason', value: flow.reason }] : []), ...(r.notes.length ? [{ name: 'Also', value: r.notes.join('; ').slice(0, 1000) }] : [])));
    return interaction.editReply({ embeds: [emb(GREEN, '✅ Channel cleared').addFields(...fields, ...(r.notes.length ? [{ name: 'Also', value: r.notes.map(n => `\u2022 ${n}`).join('\n').slice(0, 1000) }] : []))], components: [] });
}

module.exports = { flows, handleChannelClick, runChannel };
