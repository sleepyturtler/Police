// The Sting Operation panel ("st:").
const { handleSting } = require('../sting-panel');

const matches = interaction => typeof interaction.customId === 'string' && interaction.customId.startsWith('st:');

module.exports = { matches, handle: handleSting };
