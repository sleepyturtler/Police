// Clickable command mentions. Discord shows </warning give:123456789012345678> as a blue, clickable /warning give.
//
// The ID is per bot application (the Beta bot and the live bot have different ones), so nothing is hardcoded: when the bot
// registers its commands on startup, Discord returns each command with its ID and setCommands() remembers them. A
// subcommand mention uses its parent command's ID. Until the IDs are known (or for a command that does not exist) cmd()
// falls back to the same words as inline code, so a message is never wrong, just not clickable.
//
// Mentions are not rendered inside inline code, embed titles, footers, button or menu labels, so use cmd() in body text only.
const ids = new Map(); // command name -> id

// Remembers the IDs from the result of registering the commands (a Collection or array of ApplicationCommand).
function setCommands(commands) {
    ids.clear();
    for (const c of (typeof commands?.values === 'function' ? [...commands.values()] : commands ?? [])) if (c?.name && c?.id) ids.set(c.name, String(c.id));
    return ids.size;
}

// cmd('kick') or cmd('config warnings'): the clickable mention, or `/config warnings` when the ID is not known.
function cmd(path) {
    const name = String(path).trim().replace(/^\//, ''), id = ids.get(name.split(' ')[0]);
    return id ? `</${name}:${id}>` : `\`/${name}\``;
}

// The same words without any markup, for places that cannot show a mention (titles, labels, logs).
const plain = path => `/${String(path).trim().replace(/^\//, '')}`;

const known = () => ids.size > 0;

module.exports = { cmd, known, plain, setCommands, _ids: ids };
