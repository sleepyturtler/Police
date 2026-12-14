// /setup: opens the welcome message and setup guide again (privately).
const { MessageFlags } = require('discord.js');
const { renderWelcome } = require('../welcome');

async function runSetup(ctx) {
    const { interaction, reply } = ctx;
    return reply({ ...renderWelcome(interaction.guild, { user: interaction.user, rerun: true }), flags: [MessageFlags.Ephemeral] });
}

module.exports = { runSetup };
