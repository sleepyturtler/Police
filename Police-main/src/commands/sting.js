// /sting: opens the Sting Operation panel, or creates a fresh trap channel and ends on that same panel.
// Everything else (level, channel, timeout length, warning message, daily rename, on/off) lives on the panel itself.
const { ChannelType, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { cmd } = require('../mentions');
const { logChange } = require('../helpers');
const { randomChannelName, refreshWarning, updateStingConfig } = require('../honeypot/config');
const { renderSting } = require('../sting-panel');

// Creates the trap channel, switches the sting on and posts the warning. Shared by /sting setup and the setup guide.
async function createStingChannel(guild, user, rawName) {
    const guildId = guild.id, name = (rawName ? rawName.toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').trim().replace(/\s+/g, '-').slice(0, 90) : '') || randomChannelName();
    const channel = await guild.channels.create({ name, type: ChannelType.GuildText, topic: 'Restricted area. Do not post here.', position: 0, permissionOverwrites: [{ id: guild.roles.everyone.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory] }], reason: `Sting Operation setup by ${user.tag}` });
    let st = await updateStingConfig(guildId, { enabled: true, channelId: channel.id, warningMessageId: null, lastRenameAt: Date.now() });
    const id = await refreshWarning(channel, st); if (id) st = await updateStingConfig(guildId, { warningMessageId: id });
    logChange(guild, guildId, user, 'Sting Operation', `Sting channel ${channel} created and switched on.`);
    return channel;
}

async function runSting(ctx) {
    const { interaction, reply } = ctx, guild = interaction.guild, sub = interaction.options.getSubcommand(), eph = { flags: [MessageFlags.Ephemeral] };

    if (sub === 'view') return reply({ ...(await renderSting(guild)), ...eph });

    if (sub === 'setup') {
        if (!guild.members.me.permissions.has(P.ManageChannels)) return reply(`❌ I need the "Manage Channels" permission to create the channel. Give it to me, or make a channel yourself and pick it on the panel (${cmd('sting view')}).`);
        await interaction.deferReply(eph);
        try { await createStingChannel(guild, interaction.user, interaction.options.getString('name')); return reply({ ...(await renderSting(guild, { title: 'Sting Operation Active' })) }); }
        catch (e) { console.error('sting setup:', e.message); return reply(`❌ Could not create the channel: ${e.message}`); }
    }
}

module.exports = { createStingChannel, runSting };
