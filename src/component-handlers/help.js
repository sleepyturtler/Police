// Help page navigation buttons.
const { MessageFlags } = require('discord.js');
const { helpOverviewScreen, helpScreen } = require('../ui/help');

function matches(interaction) {
    return interaction.isButton() && interaction.customId.startsWith('help_');
}

async function handle(interaction) {
    if (!interaction.isButton()) return;
    const { customId } = interaction, screen = customId === 'help_back' ? helpOverviewScreen() : helpScreen(customId);
    if (!screen) return;
    // A help message sent before this version is not Components V2, and a message cannot be turned into V2 by editing it,
    // so the page opens as a new private message instead.
    if (!interaction.message?.flags?.has?.(MessageFlags.IsComponentsV2)) return interaction.reply({ ...screen, flags: [MessageFlags.Ephemeral] });
    return interaction.update(screen);
}

module.exports = { matches, handle };
