// The Sting Operation panel: one ephemeral message that shows every setting and holds every control. /sting view opens it,
// and /sting setup ends on the same panel. Every control saves at once and the message updates in place.
//
//   st:<guildId>:<action>      level, channel, toggle, timeout, timeoutmodal, warnmsg, rename, view
//
// Like the config panels it keeps no state of its own: every click re-reads the saved settings and re-checks permissions.
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder,
    PermissionFlagsBits: P, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { MAX_TIMEOUT_MS } = require('./constants');
const { cmd } = require('./mentions');
const { formatDuration, hasCommandPermission, logChange, parseDuration } = require('./helpers');
const { STING_LEVELS, getStingConfig, refreshWarning, updateStingConfig, windowText } = require('./honeypot/config');
const { NEEDS, PERM_NAMES } = require('./honeypot/punish');

const EPH = [MessageFlags.Ephemeral];
const trim = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '\u2026' : String(s));
const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const reject = (interaction, text) => interaction.reply({ content: text, flags: EPH });

// Things that would stop the sting from working, shown on the panel so they are hard to miss.
function problems(guild, st) {
    const out = [], me = guild.members.me, ch = st.channelId && guild.channels.cache.get(st.channelId);
    if (st.enabled && st.channelId && !ch) out.push(`The sting channel no longer exists. Pick a channel below or run ${cmd('sting setup')}.`);
    if (ch) {
        const everyone = ch.permissionsFor(guild.roles.everyone);
        if (!everyone?.has(P.ViewChannel) || !everyone.has(P.SendMessages)) out.push('@everyone cannot both see and post in the channel, so spam bots may never reach it.');
        if (!me.permissionsIn(ch).has([P.ViewChannel, P.SendMessages, P.ManageMessages])) out.push('I need View Channel, Send Messages and Manage Messages in the sting channel.');
    }
    const missing = NEEDS[st.level].filter(perm => !me.permissions.has(perm));
    if (missing.length) out.push(`The **${STING_LEVELS[st.level].label}** level needs these permissions, which I do not have: ${missing.map(m => PERM_NAMES[m]).join(', ')}.`);
    if (st.dailyRename && !me.permissions.has(P.ManageChannels)) out.push('Daily rename needs the Manage Channels permission, which I do not have.');
    return out;
}

// The panel: the settings as an embed, the controls as components.
async function renderSting(guild, { title = 'Sting Operation', note = null } = {}) {
    const g = guild.id, st = await getStingConfig(g), L = STING_LEVELS[st.level];
    const e = new EmbedBuilder().setColor('#5865F2').setTitle(title).setTimestamp()
        .setDescription(`${note ? note + '\n\n' : ''}A channel that real members have no reason to post in. Spam bots and hijacked accounts post in every channel they can see, and anyone who posts here gets the punishment below. Staff are never punished, so test it with an alt account.`)
        .addFields({ name: 'Status', value: st.enabled ? 'Active' : 'Off', inline: true }, { name: 'Channel', value: st.channelId ? `<#${st.channelId}>` : `Not set. Pick one below or run ${cmd('sting setup')}.`, inline: true },
            { name: 'Level', value: `**${L.label}**: ${L.short} (last ${windowText()})`, inline: false },
            { name: 'Timeout length', value: `${st.timeoutDisplay}${st.level === 'timeout' ? '' : ' (only used by the timeout level)'}`, inline: true }, { name: 'Warning message', value: st.warningMessage ? 'Posted in the channel' : 'Off', inline: true }, { name: 'Daily rename', value: st.dailyRename ? 'On' : 'Off', inline: true });
    const issues = problems(guild, st);
    if (issues.length) e.addFields({ name: '\u26A0\uFE0F Needs attention', value: issues.map(i => `\u2022 ${i}`).join('\n').slice(0, 1024) });
    const levelMenu = new StringSelectMenuBuilder().setCustomId(`st:${g}:level`).setPlaceholder('Punishment level')
        .addOptions(Object.entries(STING_LEVELS).map(([value, l]) => ({ label: l.label, description: trim(l.short, 100), value, default: value === st.level })));
    const chanMenu = new ChannelSelectMenuBuilder().setCustomId(`st:${g}:channel`).setPlaceholder('Sting channel').addChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
    if (st.channelId && guild.channels.cache.has(st.channelId)) chanMenu.setDefaultChannels(st.channelId);
    return { embeds: [e], components: [row(levelMenu), row(chanMenu), row(
        button(`st:${g}:toggle`, `Sting: ${st.enabled ? 'On' : 'Off'}`, st.enabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        button(`st:${g}:timeout`, `Timeout length: ${st.timeoutDisplay}`),
        button(`st:${g}:warnmsg`, `Warning message: ${st.warningMessage ? 'On' : 'Off'}`),
        button(`st:${g}:rename`, `Daily rename: ${st.dailyRename ? 'On' : 'Off'}`),
        button(`st:${g}:view`, 'Refresh'))] };
}

async function handleSting(interaction) {
    const [, guildId, action] = interaction.customId.split(':'), guild = interaction.guild;
    if (!guild || guild.id !== guildId) return reject(interaction, '\u274C Invalid interaction.');
    if (!await hasCommandPermission(interaction, guildId)) return reject(interaction, '\u274C No permission.');
    const log = text => logChange(guild, guildId, interaction.user, 'Sting Operation', text); // every change goes to the mod log
    // Anything that talks to Discord first acknowledges the click, so the 3 second limit cannot expire.
    const show = async note => (interaction.deferred ? interaction.editReply(await renderSting(guild, { note })) : interaction.update(await renderSting(guild, { note })));
    let st = await getStingConfig(guildId);
    const channelOf = () => st.channelId && guild.channels.cache.get(st.channelId);
    // Keeps the posted warning text in step with the level, and posts it when it is missing.
    const syncWarning = async () => { const ch = channelOf(); if (ch && st.warningMessage) { const id = await refreshWarning(ch, st); if (id && id !== st.warningMessageId) st = await updateStingConfig(guildId, { warningMessageId: id }); } };

    if (action === 'view') return show();

    if (action === 'level') {
        const level = interaction.values?.[0]; if (!STING_LEVELS[level]) return show('\u274C Unknown level.');
        await interaction.deferUpdate();
        st = await updateStingConfig(guildId, { level }); await syncWarning();
        log(`Level set to ${STING_LEVELS[level].label}.`);
        return show(`\u2705 Level is now **${STING_LEVELS[level].label}**.`);
    }

    if (action === 'channel') {
        const channel = interaction.channels?.first(); if (!channel) return show('\u274C No channel selected.');
        await interaction.deferUpdate();
        st = await updateStingConfig(guildId, { enabled: true, channelId: channel.id, warningMessageId: null, lastRenameAt: Date.now() });
        await syncWarning();
        log(`Sting channel set to ${channel} and switched on.`);
        return show(`\u2705 ${channel} is now the sting channel, and the sting is on.`);
    }

    if (action === 'toggle') {
        if (!st.enabled && !st.channelId) return show(`\u274C Pick a channel first, or run ${cmd('sting setup')} to create one.`);
        st = await updateStingConfig(guildId, { enabled: !st.enabled });
        log(`Sting turned ${st.enabled ? 'on' : 'off'}.${st.enabled ? '' : ' The channel and its warning message were left as they are.'}`);
        return show(st.enabled ? '\u2705 The sting is on.' : '\u2705 The sting is off. The channel and its warning message were left as they are.');
    }

    if (action === 'timeout') {
        return interaction.showModal(new ModalBuilder().setCustomId(`st:${guildId}:timeoutmodal`).setTitle('Sting timeout length').addComponents(row(
            new TextInputBuilder().setCustomId('duration').setLabel('Timeout length (used by the timeout level)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20).setPlaceholder('e.g. 1d, 12h or 30m').setValue(String(st.timeoutDisplay).slice(0, 20)))));
    }
    if (action === 'timeoutmodal') {
        const dur = parseDuration(interaction.fields.getTextInputValue('duration') || '');
        if (!dur || dur.isForever) return show('\u274C Invalid timeout length. Use something like `1d`, `12h` or `30m`.');
        if (dur.totalMs > MAX_TIMEOUT_MS) return show('\u274C Timeouts cannot exceed 28 days.');
        const display = formatDuration(dur.days, dur.hours, dur.minutes, dur.seconds);
        st = await updateStingConfig(guildId, { timeoutMs: dur.totalMs, timeoutDisplay: display });
        log(`Timeout length set to ${display}.`);
        return show(`\u2705 Timeout length is now **${display}**.${st.level === 'timeout' ? '' : ' It is only used when the level is Timeout + delete.'}`);
    }

    if (action === 'warnmsg') {
        await interaction.deferUpdate();
        const before = st; st = await updateStingConfig(guildId, { warningMessage: !before.warningMessage });
        const ch = channelOf();
        if (ch) {
            if (st.warningMessage) await syncWarning();
            else if (before.warningMessageId) { await ch.messages.delete(before.warningMessageId).catch(() => {}); st = await updateStingConfig(guildId, { warningMessageId: null }); }
        }
        log(`Warning message turned ${st.warningMessage ? 'on' : 'off'}.`);
        return show(`\u2705 The warning message is ${st.warningMessage ? 'on' : 'off'}.`);
    }

    if (action === 'rename') {
        st = await updateStingConfig(guildId, { dailyRename: !st.dailyRename, ...(!st.dailyRename ? { lastRenameAt: Date.now() } : {}) });
        log(`Daily rename turned ${st.dailyRename ? 'on' : 'off'}.`);
        return show(`\u2705 Daily rename is ${st.dailyRename ? 'on' : 'off'}.`);
    }
}

module.exports = { handleSting, problems, renderSting };
