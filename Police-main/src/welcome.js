// The welcome message and setup guide. It is posted when the bot joins a server and can be reopened any time with /setup.
//
// One embed with a goal menu and four buttons. Picking goals opens a short wizard (one screen per goal, in one ephemeral
// message); Quick-Start sets up the recommended basics after a confirmation that lists exactly what it will create.
//
//   wz:<guildId>:goals                  the goal menu on the welcome message
//   wz:<guildId>:qs | qsgo | home | help
//   wz:<guildId>:<action>:<goals>:<i>   a wizard screen: <goals> is the chosen goal letters in order, <i> the current one
//
// Like the other panels it keeps no state: every click re-reads the saved settings and re-checks permissions.
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, MessageFlags,
    PermissionFlagsBits: P, RoleSelectMenuBuilder, StringSelectMenuBuilder,
} = require('discord.js');
const { deliver, findAnnouncementChannel, ownerOf } = require('./announce');
const { client } = require('./client');
const { SUPPORT_SERVER_URL, WEBSITE_URL } = require('./constants');
const { getConfig, saveConfig } = require('./db');
const { deliverLog, hasCommandPermission, logChange, logChannelProblems } = require('./helpers');
const { getStingConfig } = require('./honeypot/config');
const Paths = require('./paths');
const R = require('./reasons');
const { getCrossPostConfig } = require('./spam/crosspost');
const { getSpamConfig } = require('./spam/spam');
const { getScamProtConfig } = require('./scam/store');
const { cmd, plain } = require('./mentions');
const { helpOverviewScreen } = require('./ui/help');
const { BLUE: BLUE_ACCENT, view } = require('./ui/v2');

const EPH = [MessageFlags.Ephemeral];
const GOALS = {
    a: { label: 'Moderator access role', description: 'Who can use the moderation commands' },
    l: { label: 'Mod-log channel', description: 'Where every moderation action is recorded' },
    w: { label: 'Warning levels and roles', description: 'Warnings that give a role for a while' },
    r: { label: 'Premade reasons', description: 'Quick reasons for warnings, timeouts and bans' },
    s: { label: 'Sting Operation', description: 'A trap channel that catches spam bots' },
    p: { label: 'Spam and scam protection', description: 'Already on: see the settings' },
};
const ORDER = Object.keys(GOALS);
// What Quick-Start creates: three warning roles with named levels, and escalation after three warnings at a level.
const DAY = 86400e3;
const STARTER = [
    { role: 'Warning 1', name: 'First warning', ms: 7 * DAY, display: '7d' },
    { role: 'Warning 2', name: 'Second warning', ms: 14 * DAY, display: '14d' },
    { role: 'Warning 3', name: 'Final warning', ms: 30 * DAY, display: '30d' },
];
const STARTER_THRESHOLD = 3;

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const sortGoals = letters => ORDER.filter(k => letters.includes(k));
const can = (guild, perm) => guild.members.me.permissions.has(perm);

// ── The welcome message ────────────────────────────────────────────────────
// Every screen here is built directly as Components V2 (see view() in ui/v2.js), not as an embed, so the command mentions in the
// text (see mentions.js) reach Discord exactly as written. A screen is a container of text blocks with the controls under it.
const screen = (title, body, rows = [], { thumb = null, foot = null } = {}) => view(BLUE_ACCENT, [`## ${title}${body ? `\n${body}` : ''}`, foot ? `-# ${foot}` : null], rows, { thumb });

// `user` is who added the bot (welcome) or who opened /setup (rerun). `dm` is the plain version sent to a person when no channel works.
function renderWelcome(guild, { user = null, rerun = false, dm = false } = {}) {
    const g = guild.id, who = user ? (rerun ? `\u{1F46E} Setup opened by ${user}. ` : `\u{1F46E} Added by ${user}. `) : '';
    const body = `Thanks for adding **Police** to **${guild.name}**! Tell me what you want to set up and I will walk you through it, or press **Quick-Start** to put the recommended basics in place right away.\n\n`
        + `Scam, spam and cross-channel protection are already switched on.\n\n${who}${dm ? `Run ${plain('setup')} in your server to continue.` : 'Select one or more goals below to start the setup guide.'}`;
    const foot = `Tip: you can re-run this setup anytime with ${dm ? plain('setup') : cmd('setup')}.`;
    const thumb = client.user?.displayAvatarURL?.() ?? null;
    if (dm) return screen('\u{1F6A8} Police reporting for duty!', body, [], { thumb, foot });
    const menu = new StringSelectMenuBuilder().setCustomId(`wz:${g}:goals`).setPlaceholder('What do you want to set up?').setMinValues(1).setMaxValues(ORDER.length)
        .addOptions(ORDER.map(k => ({ label: GOALS[k].label, description: GOALS[k].description, value: k })));
    return screen('\u{1F6A8} Police reporting for duty!', body, [row(menu), row(button(`wz:${g}:qs`, 'Quick-Start', ButtonStyle.Success), button(`wz:${g}:help`, 'Commands', ButtonStyle.Primary),
        new ButtonBuilder().setLabel('Website').setStyle(ButtonStyle.Link).setURL(WEBSITE_URL), new ButtonBuilder().setLabel('Support').setStyle(ButtonStyle.Link).setURL(SUPPORT_SERVER_URL))], { thumb, foot });
}

// Posts it where staff will see it, the same way Notifyer routes its announcements: a private staff channel if there is one
// (see announce.js), else a DM to whoever added me, else a DM to the owner. The setup buttons only work for administrators
// and the moderator role, so a staff channel is the right place. Only channels the person who added me can read are used.
async function sendWelcome(guild, adder = null) {
    const viewer = adder ? await guild.members.fetch(adder.id).catch(() => null) : null;
    const sent = await deliver(renderWelcome(guild, { user: adder }), { channel: findAnnouncementChannel(guild, { viewer }), users: [adder, () => ownerOf(guild)], dmPayload: renderWelcome(guild, { user: adder, dm: true }) });
    return sent?.channel ?? sent?.user ?? null;
}

// ── Things the guide creates ───────────────────────────────────────────────
// The mod-log channel: an existing #mod-log I can write in, or a new private one (administrators, the access role and me).
async function createLogChannel(guild, user) {
    const cfg = await getConfig(guild.id), me = guild.members.me, name = 'mod-log';
    let channel = [...guild.channels.cache.values()].find(c => c.type === ChannelType.GuildText && c.name === name && c.permissionsFor?.(me)?.has([P.ViewChannel, P.SendMessages])), reused = !!channel;
    if (!channel) {
        if (!can(guild, P.ManageChannels)) return { error: 'I need the "Manage Channels" permission to create the channel.' };
        const allowStaff = cfg.accessRoleId && guild.roles.cache.has(cfg.accessRoleId) ? [{ id: cfg.accessRoleId, allow: [P.ViewChannel, P.ReadMessageHistory] }] : [];
        channel = await guild.channels.create({ name, type: ChannelType.GuildText, topic: 'Police mod log: every moderation action is recorded here.', reason: `Setup guide, opened by ${user.tag}`,
            permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [P.ViewChannel] }, { id: me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory] }, ...allowStaff] });
    }
    cfg.logChannelId = channel.id; cfg.supportLinkAnnounced = true; saveConfig(guild.id, cfg);
    const sent = await deliverLog(guild, guild.id, { content: `\u{1F4CC} Mod log connected. Every moderation action will be recorded here. Support server: ${SUPPORT_SERVER_URL}` }, { report: false });
    logChange(guild, guild.id, user, 'Setup guide', `Mod-log channel set to ${channel}${reused ? ' (existing channel)' : ' (created)'}.`);
    return { channel, reused, warning: sent.error ?? null };
}

// Three warning roles, named levels, and escalation after three warnings at a level. Only when no level exists yet.
async function createStarterLevels(guild, user) {
    if (!can(guild, P.ManageRoles)) return { error: 'I need the "Manage Roles" permission to create the warning roles.' };
    const cfg = await getConfig(guild.id), path = Paths.getPath(cfg);
    if (Paths.warnableLevels(path).length) return { error: 'This server already has warning levels, so I left them alone.' };
    const made = [];
    try {
        for (const [i, s] of STARTER.entries()) {
            const role = await guild.roles.create({ name: s.role, mentionable: false, reason: `Setup guide, opened by ${user.tag}` });
            const r = await Paths.setLevel(guild.id, path.id, i + 1, { name: s.name, roleId: role.id, roleName: role.name, durationMs: s.ms, isForever: false, durationDisplay: s.display });
            if (r.error) throw new Error(r.error);
            made.push(`${s.name}: ${role} for ${s.display}`);
        }
        for (const level of [1, 2]) await Paths.addRule(guild.id, path.id, { level, threshold: STARTER_THRESHOLD });
    } catch (e) { return { error: `Stopped after ${made.length} of ${STARTER.length} levels: ${e.message}`, made }; }
    logChange(guild, guild.id, user, 'Setup guide', `Starter warning levels created: ${made.join('; ')}. Escalation after ${STARTER_THRESHOLD} warnings at a level.`);
    return { made };
}

// ── Wizard screens ─────────────────────────────────────────────────────────
const stepIds = (g, action, goals, i) => `wz:${g}:${action}:${goals}:${i}`;

async function renderStep(guild, goals, i, note = null) {
    const g = guild.id, goal = goals[i];
    if (!goal) return renderDone(guild);
    const cfg = await getConfig(g), last = i === goals.length - 1, gs = goals.join(''), rows = [], lead = note ? `${note}\n\n` : '';
    let body;
    if (goal === 'a') {
        body = `${lead}Members with this role can use the moderation commands. Administrators always can.\n\n**Now:** ${cfg.accessRoleId ? `<@&${cfg.accessRoleId}>` : 'not set, so only administrators have access.'}`;
        rows.push(row(new RoleSelectMenuBuilder().setCustomId(stepIds(g, 'role', gs, i)).setPlaceholder('Pick the moderator role')));
    } else if (goal === 'l') {
        const issues = logChannelProblems(guild, cfg);
        body = `${lead}Every moderation action and settings change is recorded in one channel.\n\n**Now:** ${cfg.logChannelId ? `<#${cfg.logChannelId}>` : 'not set.'}${issues.length ? `\n\n\u26A0\uFE0F ${issues.join(' ')}` : ''}`;
        rows.push(row(new ChannelSelectMenuBuilder().setCustomId(stepIds(g, 'logch', gs, i)).setPlaceholder('Pick an existing channel').addChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1)));
        rows.push(row(button(stepIds(g, 'mklog', gs, i), 'Create a private #mod-log', ButtonStyle.Success)));
    } else if (goal === 'w') {
        const have = Paths.warnableLevels(Paths.getPath(cfg)).length;
        body = `${lead}Warnings give a role for a set time and can escalate. Each level has a name, a role and a duration.\n\n${have ? `**Now:** ${have} level${have === 1 ? '' : 's'} set up. Change them with ${cmd('config warnings')}.` : `**Now:** none. I can create **${STARTER.map(s => s.role).join(', ')}** with levels called ${STARTER.map(s => s.name).join(', ')} (${STARTER.map(s => s.display).join(', ')}), escalating after ${STARTER_THRESHOLD} warnings at a level. Or build your own with ${cmd('config warnings')}.`}`;
        if (!have) rows.push(row(button(stepIds(g, 'mkwarn', gs, i), 'Create the starter levels', ButtonStyle.Success)));
    } else if (goal === 'r') {
        const list = R.reasonList(cfg);
        body = `${lead}Premade reasons appear as suggestions in the \`reason\` option of ${cmd('warning give')}, ${cmd('timeout give')}, ${cmd('kick')} and ${cmd('ban give')}, and in the warning guide.\n\n${list.length ? list.map((r, n) => `${n + 1}. ${r.text}`).join('\n') : 'None yet.'}\n\nAdd, edit or remove them in ${cmd('config warnings')}, on the **Reasons** tab.`;
    } else if (goal === 's') {
        const st = await getStingConfig(g);
        body = `${lead}A channel real members have no reason to post in. Spam bots and hijacked accounts post everywhere, and anyone who posts there is punished (staff never are).\n\n**Now:** ${st.enabled && st.channelId ? `active in <#${st.channelId}>. Change it with ${cmd('sting view')}.` : 'not set up.'}`;
        if (!(st.enabled && st.channelId)) rows.push(row(button(stepIds(g, 'mksting', gs, i), 'Create the sting channel', ButtonStyle.Success)));
    } else {
        const [sp, cp, sc] = await Promise.all([getSpamConfig(g), getCrossPostConfig(g), getScamProtConfig(g)]), on = v => (v.enabled ? 'on' : 'off');
        body = `${lead}These are on by default with recommended settings:\n\n\u2022 **Spam:** ${on(sp)}. ${sp.count} similar messages in ${Math.round(sp.windowMs / 1000)}s. Tune with ${cmd('spam config')}.\n\u2022 **Cross-channel:** ${on(cp)}. The same message in ${cp.count} channels. Tune with ${cmd('crosspost config')}.\n\u2022 **Scam images:** ${on(sc)}. Upload known scam images with ${cmd('scam add')} and any copy is removed. Tune with ${cmd('scam config')}.`;
    }
    rows.push(row(button(stepIds(g, 'next', gs, i), last ? 'Finish' : 'Next', last ? ButtonStyle.Success : ButtonStyle.Primary), button(`wz:${g}:home`, 'Back to start')));
    return screen(`Step ${i + 1} of ${goals.length}: ${GOALS[goal].label}`, body, rows);
}

const renderDone = (guild, lines = [], title = '\u2705 Setup finished') => screen(title, `${lines.length ? `${lines.map(l => `\u2022 ${l}`).join('\n')}\n\n` : ''}You can change everything later: ${cmd('config settings')}, ${cmd('config warnings')}, ${cmd('sting view')}. Run ${cmd('setup')} to open this guide again and ${cmd('help')} for every command.`);

// What Quick-Start would do, shown for confirmation.
async function renderQuickStart(guild) {
    const cfg = await getConfig(guild.id), logOk = cfg.logChannelId && guild.channels.cache.has(cfg.logChannelId), haveLevels = Paths.warnableLevels(Paths.getPath(cfg)).length > 0;
    const canChannels = can(guild, P.ManageChannels), canRoles = can(guild, P.ManageRoles), todo = [], hasModLog = [...guild.channels.cache.values()].some(c => c.name === 'mod-log');
    const lines = [
        logOk ? `\u2022 Mod log: already set to <#${cfg.logChannelId}>. Kept.` : canChannels || hasModLog ? '\u2022 Mod log: a private **#mod-log** channel, visible to administrators' + `${cfg.accessRoleId ? ' and the moderator role' : ''}, and set as the log channel.` : '\u2022 Mod log: skipped, because I need the "Manage Channels" permission.',
        haveLevels ? '\u2022 Warning levels: already set up. Kept.' : canRoles ? `\u2022 Warning levels: roles **${STARTER.map(s => s.role).join(', ')}** with levels called ${STARTER.map(s => s.name).join(', ')} (${STARTER.map(s => s.display).join(', ')}), escalating after ${STARTER_THRESHOLD} warnings at a level.` : '\u2022 Warning levels: skipped, because I need the "Manage Roles" permission.',
        '\u2022 Scam, spam and cross-channel protection: already on. Nothing to do.',
        cfg.accessRoleId ? `\u2022 Moderator role: <@&${cfg.accessRoleId}>. Kept.` : `\u2022 Moderator role: not changed. Pick it in the guide or with ${cmd('config settings')}, otherwise only administrators can moderate.`,
    ];
    if (!logOk && (canChannels || hasModLog)) todo.push('log');
    if (!haveLevels && canRoles) todo.push('levels');
    const g = guild.id;
    return screen('\u26A1 Quick-Start: this is what I will do', `${lines.join('\n')}\n\nNothing else is created or changed.`,
        [row(button(`wz:${g}:qsgo`, todo.length ? 'Do it' : 'Nothing to create', ButtonStyle.Success, !todo.length), button(`wz:${g}:home`, 'Cancel'))]);
}

// ── Clicks ─────────────────────────────────────────────────────────────────
async function handleWelcome(interaction) {
    const [, guildId, action, goalStr = '', idxStr = '0'] = interaction.customId.split(':'), guild = interaction.guild, goals = sortGoals(goalStr.split('')), i = Math.max(0, parseInt(idxStr, 10) || 0);
    const refuse = text => interaction.reply({ content: text, flags: EPH });
    if (!guild || guild.id !== guildId) return refuse(`\u274C Run ${cmd('setup')} in your server to use the setup guide.`);
    if (!await hasCommandPermission(interaction, guildId)) return refuse('\u274C Only administrators and the moderator role can use the setup guide.');
    // Clicks on the public welcome message answer privately; clicks inside the guide update their own message.
    const fromPublic = !interaction.message?.flags?.has?.(MessageFlags.Ephemeral);
    const show = payload => (interaction.deferred ? interaction.editReply(payload) : fromPublic ? interaction.reply({ ...payload, flags: EPH }) : interaction.update(payload));
    const stay = async note => show(await renderStep(guild, goals, i, note));
    const slow = () => interaction.deferUpdate(); // anything that talks to Discord first acknowledges the click

    if (action === 'goals') { const picked = sortGoals(interaction.values ?? []); return picked.length ? show(await renderStep(guild, picked, 0)) : refuse('\u274C Pick at least one goal.'); }
    if (action === 'home') return show(renderWelcome(guild, { user: interaction.user, rerun: true }));
    if (action === 'help') return show(helpOverviewScreen());
    if (action === 'next') return show(await renderStep(guild, goals, i + 1));
    if (action === 'qs') return show(await renderQuickStart(guild));

    if (action === 'qsgo') {
        await slow(); const out = [], problems = [], cfg = await getConfig(guildId);
        if (!(cfg.logChannelId && guild.channels.cache.has(cfg.logChannelId))) { const r = await createLogChannel(guild, interaction.user).catch(e => ({ error: e.message })); r.error ? problems.push(`Mod log: ${r.error}`) : out.push(`Mod log: ${r.channel}${r.reused ? ' (existing channel)' : ' (created)'}.${r.warning ? ` \u26A0\uFE0F ${r.warning}` : ''}`); }
        const lv = await createStarterLevels(guild, interaction.user).catch(e => ({ error: e.message }));
        if (lv.made?.length) out.push(`Warning levels: ${lv.made.join('; ')}.`); if (lv.error && !/already has/.test(lv.error)) problems.push(`Warning levels: ${lv.error}`);
        return show(renderDone(guild, [...out, ...problems.map(p => `\u26A0\uFE0F ${p}`)], problems.length ? '\u26A1 Quick-Start finished with problems' : '\u26A1 Quick-Start finished'));
    }

    // wizard actions
    if (action === 'role') {
        const role = interaction.roles?.first(); if (!role) return stay('\u274C No role selected.');
        if (role.id === guild.id) return stay('\u274C You cannot use @everyone.');
        if (role.managed) return stay('\u274C You cannot use a managed or bot role.');
        const cfg = await getConfig(guildId); cfg.accessRoleId = role.id; saveConfig(guildId, cfg);
        logChange(guild, guildId, interaction.user, 'Setup guide', `Access role set to ${role.name}.`);
        return stay(`\u2705 Members with ${role} can now use the moderation commands.`);
    }
    if (action === 'logch') {
        const ch = interaction.channels?.first(); if (!ch) return stay('\u274C No channel selected.');
        await slow(); const cfg = await getConfig(guildId); cfg.logChannelId = ch.id; cfg.supportLinkAnnounced = true; saveConfig(guildId, cfg);
        const sent = await deliverLog(guild, guildId, { content: `\u{1F4CC} Mod log connected. Every moderation action will be recorded here. Support server: ${SUPPORT_SERVER_URL}` }, { report: false });
        if (!sent.error) logChange(guild, guildId, interaction.user, 'Setup guide', `Mod-log channel set to ${ch}.`);
        return stay(sent.error ? `\u26A0\uFE0F Saved ${ch}, but ${sent.error}. Fix that and pick it again.` : `\u2705 Mod actions are now logged to ${ch}.`);
    }
    if (action === 'mklog') { await slow(); const r = await createLogChannel(guild, interaction.user).catch(e => ({ error: e.message })); return stay(r.error ? `\u274C ${r.error}` : `\u2705 ${r.channel} is the mod log${r.reused ? ' (it already existed)' : ' and only staff can see it'}.${r.warning ? ` \u26A0\uFE0F ${r.warning}` : ''}`); }
    if (action === 'mkwarn') { await slow(); const r = await createStarterLevels(guild, interaction.user).catch(e => ({ error: e.message })); return stay(r.error ? `\u274C ${r.error}` : `\u2705 Created: ${r.made.join('; ')}.`); }
    if (action === 'mksting') {
        if (!can(guild, P.ManageChannels)) return stay('\u274C I need the "Manage Channels" permission to create the channel.');
        await slow(); const { createStingChannel } = require('./commands/sting'); const ch = await createStingChannel(guild, interaction.user).catch(e => ({ error: e.message }));
        return stay(ch.error ? `\u274C ${ch.error}` : `\u2705 ${ch} is the sting channel, and the trap is on.`);
    }
}

module.exports = { GOALS, STARTER, createLogChannel, createStarterLevels, handleWelcome, renderQuickStart, renderStep, renderWelcome, sendWelcome };
