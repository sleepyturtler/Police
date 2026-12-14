// The guided /warning give flow: path, level, reason, confirmation. Everything happens in one ephemeral message
// that only the moderator who started it can use, expires after FLOW_TTL_MS, and issues the warning exactly once.
//
//   /warning give user:        guided flow
//   /warning give user level:  the one-step shortcut (on the chosen or first path). The level can be a number or a name.
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits,
    StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { FLOW_TTL_MS } = require('./constants');
const { cmd } = require('./mentions');
const { activeWarnings, getConfig } = require('./db');
const { hasCommandPermission, logMod } = require('./helpers');
const { getPath, getPaths, levelLabel, multiPath, pathLabel, pathList, warnableLevels, warningPathId } = require('./paths');
const { reasonList } = require('./reasons');
const { applyWarning, checkEscalation, forecastEscalation } = require('./warnings');

const EPH = [MessageFlags.Ephemeral], BLUE = '#5865F2', RED = '#ff0000';
const flows = new Map(); // flowId -> state. Bounded and short lived.
const MAX_FLOWS = 200;

const emb = (title, color = BLUE) => new EmbedBuilder().setColor(color).setTitle(title).setTimestamp();
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const cleanReason = s => String(s ?? '').slice(0, 1000).replace(/[\x00-\x1F\x7F]/g, '').trim();
const trim = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '\u2026' : String(s));

function remember(flow) {
    if (flows.size >= MAX_FLOWS) flows.delete(flows.keys().next().value);
    flows.set(flow.id, flow);
    setTimeout(() => flows.delete(flow.id), FLOW_TTL_MS).unref();
}

// What a warning on this path would do, in words, for the user and the moderator.
function describeEscalation(esc, level, user, path = null) {
    if (!esc) return null;
    const lab = n => (path ? levelLabel(path, n) : `Level ${n}`);
    if (esc.escalated) return `${user} auto-escalated to **${lab(esc.nextLevel)}**${esc.role ? ` (${esc.role})` : ''}.${esc.timedOut ? ` Timeout: **${esc.timeoutDisplay}**.` : ''}${esc.hitCap ? ` Reached the cap (Level ${esc.nextLevel}).` : ''}`;
    if (esc.atCap) return `Threshold reached for ${lab(level)}, but the cap (Level ${esc.cap}) prevents further escalation.`;
    if (esc.noNextLevel) return `Threshold reached for ${lab(level)}, but Level ${esc.nextLevel} is not configured on this path.`;
    if (esc.escalationError) return `\u26A0\uFE0F Escalation failed: ${esc.escalationError}`;
    if (esc.counted) return `${esc.count} of ${esc.threshold} warnings at ${lab(level)}.`;
    return null;
}

// Applies the warning, logs it, runs escalation. Returns { error } or { embed }. Used by the guided flow and the one-step shortcut.
async function issueWarning({ guild, issuer, channelId, user, member, pathId, level, reason }) {
    const guildId = guild.id, cfg = await getConfig(guildId), path = getPath(cfg, pathId), lc = path.levels[level];
    if (!lc || lc.isTimeoutLevel) return { error: `Level ${level} is not configured${multiPath(cfg) ? ` on ${path.name}` : ''}. Use ${cmd('config warnings')} to add it.` };
    const role = guild.roles.cache.get(lc.roleId), me = guild.members.me;
    if (!role) return { error: `The configured role no longer exists. Add this level again in ${cmd('config warnings')}.` };
    if (role.position >= me.roles.highest.position) return { error: `My role must be above ${role} in the role list.` };
    if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) return { error: 'I need the "Manage Roles" permission.' };
    const result = await applyWarning(guild, member, user, guildId, level, reason, channelId, issuer.tag, { pathId: path.id });
    if (result.error) return { error: result.error };
    const multi = multiPath(cfg), where = multi ? [{ name: 'Path', value: pathLabel(path), inline: true }] : [], lab = levelLabel(path, level);
    logMod(guild, guildId, emb('Warning Issued', RED).addFields({ name: 'User', value: `${user} (${user.tag})`, inline: true }, { name: 'Level', value: lab, inline: true }, { name: 'Duration', value: result.config.durationDisplay || 'Unknown', inline: true }, ...where, { name: 'Reason', value: reason }, { name: 'Moderator', value: `${issuer}` }));
    const esc = await checkEscalation(guild, member, user, guildId, level, channelId, issuer.tag, { pathId: path.id });
    if (esc?.escalated) logMod(guild, guildId, emb('Warning Auto-Escalated', RED).addFields({ name: 'User', value: `${user} (${user.tag})`, inline: true }, { name: 'From', value: lab, inline: true }, { name: 'To', value: levelLabel(path, esc.nextLevel), inline: true }, ...where,
        ...(esc.timedOut ? [{ name: 'Timeout', value: esc.timeoutDisplay, inline: true }] : []), { name: 'Triggered by', value: `${issuer}'s warning` }));
    const text = describeEscalation(esc, level, user, path);
    const embed = emb('Warning Issued', RED).addFields({ name: 'User', value: `${user}`, inline: true }, { name: 'Level', value: lab, inline: true }, { name: 'Role', value: `${result.role}`, inline: true }, { name: 'Duration', value: result.config.durationDisplay || 'Unknown', inline: true }, ...where, { name: 'Reason', value: reason }, { name: 'Issued by', value: `${issuer}` });
    if (text) embed.addFields({ name: 'Escalation', value: text });
    return { embed, esc };
}

// ── Screens ────────────────────────────────────────────────────────────────

const cancelRow = (flow, ...before) => new ActionRowBuilder().addComponents(...before, btn(`wf:${flow.id}:cancel`, 'Cancel', ButtonStyle.Danger));
const select = (flow, action, placeholder, options) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`wf:${flow.id}:${action}`).setPlaceholder(placeholder).addOptions(options));

// Which step comes before this one, or null if it is the first.
function previousStep(flow, cfg) {
    const multi = multiPath(cfg) && !flow.pathLocked;
    if (flow.step === 'confirm') return 'reason';
    if (flow.step === 'reason') return 'level';
    if (flow.step === 'level') return multi ? 'path' : null;
    return null;
}

function progress(flow, cfg, path) {
    return [{ name: 'User', value: `<@${flow.targetId}> (${flow.targetTag})`, inline: true },
        ...(multiPath(cfg) && flow.pathId ? [{ name: 'Path', value: pathLabel(path), inline: true }] : []),
        ...(flow.level ? [{ name: 'Level', value: levelLabel(path, flow.level), inline: true }] : [])];
}

async function render(flow, note = null) {
    const cfg = await getConfig(flow.guildId), path = getPath(cfg, flow.pathId), multi = multiPath(cfg);
    const e = emb('\u26A0\uFE0F Warn Member');
    const back = previousStep(flow, cfg), backBtn = back ? [btn(`wf:${flow.id}:back`, 'Back')] : [];
    const fields = progress(flow, cfg, path), lead = note ? note + '\n\n' : '';
    if (note) e.setDescription(note);

    if (flow.step === 'path') {
        e.setDescription(lead + 'Which path is this warning for?').addFields(fields);
        return { embeds: [e], components: [select(flow, 'path', 'Choose a path\u2026', pathList(cfg).map(p => ({ label: trim(pathLabel(p), 100), description: trim(p.description || `${Object.keys(p.levels).length} levels`, 100), value: p.id }))), cancelRow(flow)] };
    }
    if (flow.step === 'level') {
        const levels = warnableLevels(path);
        if (!levels.length) {
            flows.delete(flow.id);
            return { embeds: [emb('No Warning Levels', BLUE).setDescription(`${multi ? `**${path.name}** has` : 'This server has'} no warning levels yet. Open ${cmd('config warnings')} to add one, then run ${cmd('warning give')} again.`)], components: [] };
        }
        e.setDescription(lead + 'Which level?').addFields(fields);
        return { embeds: [e], components: [select(flow, 'level', 'Choose a level\u2026', levels.slice(0, 25).map(n => ({ label: trim(levelLabel(path, n), 100), description: trim(`${path.levels[n].roleName || 'role'}, ${path.levels[n].durationDisplay || 'Unknown duration'}`, 100), value: `${n}` }))), cancelRow(flow, ...backBtn)] };
    }
    if (flow.step === 'reason') {
        const reasons = reasonList(cfg), pick = reasons.length ? [select(flow, 'reason', 'Pick a premade reason\u2026', reasons.slice(0, 25).map(r => ({ label: trim(r.text, 100), value: r.id })))] : [];
        e.setDescription(lead + `**Reason:** ${flow.reason}\n\n${reasons.length ? 'Pick a premade reason, write your own, or continue with this one.' : `Write your own reason, or continue with this one. Premade reasons can be added in ${cmd('config warnings')}.`}`).addFields(fields);
        return { embeds: [e], components: [...pick, cancelRow(flow, btn(`wf:${flow.id}:details`, 'Write my own', ButtonStyle.Primary), btn(`wf:${flow.id}:continue`, 'Continue', ButtonStyle.Success), ...backBtn)] };
    }
    // confirm
    const lc = path.levels[flow.level], fc = forecastEscalation(cfg, flow.guildId, flow.targetId, path.id, flow.level), lab = n => levelLabel(path, n);
    const mine = [...activeWarnings.values()].filter(w => w.guildId === flow.guildId && w.userId === flow.targetId && warningPathId(w, cfg) === path.id), byLevel = {};
    for (const w of mine) byLevel[w.level] = (byLevel[w.level] ?? 0) + 1;
    const have = Object.keys(byLevel).sort((a, b) => a - b).map(l => `${lab(Number(l))} x${byLevel[l]}`).join(', ') || 'None';
    let forecast = 'No escalation rule applies at this level.';
    if (fc?.atCap) forecast = `The cap (Level ${fc.cap}) is reached, so there is no further escalation.`;
    else if (fc) forecast = fc.willEscalate
        ? `**${fc.count} of ${fc.threshold}: this warning escalates them to ${lab(fc.nextLevel)}${fc.timeout ? ` with a ${fc.timeout} timeout` : ''}.**${fc.nextConfigured ? '' : ` Level ${fc.nextLevel} is not configured, so it cannot happen.`}`
        : `${fc.count} of ${fc.threshold} at ${lab(flow.level)}. ${fc.threshold - fc.count} more before ${lab(fc.nextLevel)}${fc.timeout ? ` and a ${fc.timeout} timeout` : ''}.`;
    e.setTitle('\u26A0\uFE0F Confirm Warning').setDescription(lead + `This will warn <@${flow.targetId}> and give them the role below.`)
        .addFields(...fields, { name: 'Role', value: `<@&${lc.roleId}>`, inline: true }, { name: 'Duration', value: lc.durationDisplay || 'Unknown', inline: true }, { name: 'Reason', value: flow.reason }, { name: `Active warnings${multi ? ` on ${path.name}` : ''}`, value: have }, { name: 'Escalation', value: forecast });
    return { embeds: [e], components: [cancelRow(flow, btn(`wf:${flow.id}:confirm`, 'Confirm', ButtonStyle.Success), ...backBtn)] };
}

// ── Entry points ───────────────────────────────────────────────────────────

async function startFlow(ctx, { user, member, pathId, reason }) {
    const { interaction, guildId, reply } = ctx, cfg = await getConfig(guildId);
    const flow = { id: interaction.id, modId: interaction.user.id, guildId, channelId: interaction.channel.id, targetId: user.id, targetTag: user.tag, pathId: pathId ?? null, pathLocked: !!pathId, level: null, customReason: !!reason, reason: cleanReason(reason) || 'No reason provided' };
    if (!flow.pathId) flow.pathId = getPath(cfg).id;
    flow.step = !pathId && multiPath(cfg) ? 'path' : 'level';
    remember(flow);
    await reply({ ...(await render(flow)), flags: EPH });
}

const reject = (interaction, text) => interaction.reply({ content: text, flags: EPH });

async function handleFlow(interaction) {
    const [, flowId, action] = interaction.customId.split(':'), flow = flows.get(flowId);
    const gone = () => (interaction.isFromMessage?.() || interaction.isMessageComponent?.()
        ? interaction.update({ embeds: [emb('Warning Flow Expired').setDescription(`This flow timed out or was already finished. Run ${cmd('warning give')} again.`)], components: [] })
        : reject(interaction, `\u274C This warning flow expired. Run ${cmd('warning give')} again.`));
    if (!flow) return gone();
    if (interaction.user.id !== flow.modId) return reject(interaction, '\u274C This is not your warning flow.');
    if (!interaction.guild || interaction.guild.id !== flow.guildId || !await hasCommandPermission(interaction, flow.guildId)) return reject(interaction, '\u274C You no longer have permission to do this.');
    const cfg = await getConfig(flow.guildId);

    if (action === 'cancel') { flows.delete(flowId); return interaction.update({ embeds: [emb('Warning Cancelled').setDescription('No warning was issued.')], components: [] }); }

    if (action === 'back') { const prev = previousStep(flow, cfg); if (prev) flow.step = prev; return interaction.update(await render(flow)); }

    if (action === 'path') {
        const id = interaction.values?.[0]; if (!getPaths(cfg)[id]) return interaction.update(await render(flow, '\u274C That path no longer exists.'));
        Object.assign(flow, { pathId: id, level: null }); flow.step = 'level';
        return interaction.update(await render(flow));
    }

    if (action === 'level') {
        const n = Number(interaction.values?.[0]), path = getPath(cfg, flow.pathId);
        if (!path.levels[n] || path.levels[n].isTimeoutLevel) return interaction.update(await render(flow, '\u274C That level is no longer configured.'));
        flow.level = n; flow.step = 'reason'; return interaction.update(await render(flow));
    }

    // A premade reason is used as it is. Back from the confirmation screen returns here to change it or add detail.
    if (action === 'reason') {
        const r = reasonList(cfg).find(x => x.id === interaction.values?.[0]);
        if (!r) return interaction.update(await render(flow, '\u274C That reason no longer exists.'));
        flow.reason = r.text; flow.customReason = true; flow.step = 'confirm';
        return interaction.update(await render(flow));
    }

    if (action === 'details') {
        return interaction.showModal(new ModalBuilder().setCustomId(`wf:${flowId}:modal`).setTitle('Warning reason').addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('reason').setLabel('Reason').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000).setValue(flow.reason.slice(0, 1000)))));
    }
    if (action === 'modal') {
        const r = cleanReason(interaction.fields.getTextInputValue('reason')); flow.reason = r || flow.reason; flow.customReason = true; flow.step = 'confirm';
        return interaction.update(await render(flow));
    }

    if (action === 'continue') { flow.step = 'confirm'; return interaction.update(await render(flow)); }

    if (action === 'confirm') {
        // Map.delete reports whether the flow was still there, so of two clicks that arrive together exactly one gets to continue.
        // (Both have already read the flow above; only this line decides who proceeds.)
        if (!flows.delete(flowId)) return gone();
        await interaction.deferUpdate();
        const guild = interaction.guild, member = await guild.members.fetch(flow.targetId).catch(() => null);
        const restore = async text => { flows.set(flowId, flow); flow.step = 'confirm'; return interaction.editReply(await render(flow, `\u274C ${text}`)); };
        if (!member) { flows.delete(flowId); return interaction.editReply({ embeds: [emb('Warning Cancelled').setDescription(`<@${flow.targetId}> is no longer in this server.`)], components: [] }); }
        try {
            const r = await issueWarning({ guild, issuer: interaction.user, channelId: flow.channelId, user: member.user, member, pathId: flow.pathId, level: flow.level, reason: flow.reason });
            if (r.error) return restore(r.error);
            return interaction.editReply({ embeds: [r.embed], components: [] });
        } catch (e) {
            console.error('warning flow:', e);
            return interaction.editReply({ embeds: [emb('Warning Failed').setDescription('Failed to assign the warning. Check my permissions and role order.')], components: [] });
        }
    }
}

module.exports = { describeEscalation, flows, handleFlow, issueWarning, render, startFlow };
