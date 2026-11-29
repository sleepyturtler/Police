// /sting: opens the Sting Operation panel, or creates a fresh trap channel and ends on that same panel.
// Everything else (level, channel, timeout length, warning message, daily rename, on/off) lives on the panel itself.
const { ChannelType, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { logChange } = require('../helpers');
const { getStingConfig, randomChannelName, refreshWarning, updateStingConfig } = require('../honeypot/config');
const { renderSting } = require('../sting-panel');

async function runSting(ctx) {
    const { interaction, guildId, reply } = ctx, guild = interaction.guild, sub = interaction.options.getSubcommand(), eph = { flags: [MessageFlags.Ephemeral] };

    if (sub === 'view') return reply({ ...(await renderSting(guild)), ...eph });

    if (sub === 'setup') {
        if (!guild.members.me.permissions.has(P.ManageChannels)) return reply('❌ I need the "Manage Channels" permission to create the channel. Give it to me, or make a channel yourself and pick it on the panel (`/sting view`).');
        await interaction.deferReply(eph);
        const raw = interaction.options.getString('name'), name = (raw ? raw.toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').trim().replace(/\s+/g, '-').slice(0, 90) : '') || randomChannelName();
        try {
            const channel = await guild.channels.create({ name, type: ChannelType.GuildText, topic: 'Restricted area. Do not post here.', position: 0, permissionOverwrites: [{ id: guild.roles.everyone.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory] }], reason: `Sting Operation setup by ${interaction.user.tag}` });
            let st = await updateStingConfig(guildId, { enabled: true, channelId: channel.id, warningMessageId: null, lastRenameAt: Date.now() });
            const id = await refreshWarning(channel, st); if (id) st = await updateStingConfig(guildId, { warningMessageId: id });
            logChange(guild, guildId, interaction.user, 'Sting Operation', `Sting channel ${channel} created and switched on.`);
            return reply({ ...(await renderSting(guild, { title: 'Sting Operation Active' })) });
        } catch (e) { console.error('sting setup:', e.message); return reply(`❌ Could not create the channel: ${e.message}`); }
    }
}

module.exports = { runSting };
