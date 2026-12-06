// The welcome message and setup guide ("wz:").
const { handleWelcome } = require('../welcome');

const matches = interaction => typeof interaction.customId === 'string' && interaction.customId.startsWith('wz:');

module.exports = { matches, handle: handleWelcome };
