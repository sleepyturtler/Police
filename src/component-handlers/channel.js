// The /channel clear confirmation buttons ("ch:").
const { handleChannelClick } = require('../commands/channel');

const matches = interaction => typeof interaction.customId === 'string' && interaction.customId.startsWith('ch:');

module.exports = { matches, handle: handleChannelClick };
