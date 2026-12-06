// The two live config panels. Each is one ephemeral message that updates in place as you click.
//
//   /config warnings   tabs for Levels, Escalation, Reasons and Paths (levels and escalation are per warning path, reasons are server-wide)
//   /config settings   access role, mod-log channel and DM notifications in one place
//
// A panel keeps no state of its own: every button, menu and pop-up carries what it needs in its customId
//   cw:<guildId>:<pathId>:<tab>:<action>[:<arg>]     warnings panel
//   cs:<guildId>:<action>                            settings panel
// so a panel keeps working for as long as the message exists, and every click re-checks permissions.
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder,
    PermissionFlagsBits, RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { LEVEL_NAME_MAX_LENGTH, MAX_PATHS, MAX_REASONS, MAX_TIMEOUT_MS, REASON_MAX_LENGTH, SUPPORT_SERVER_URL } = require('./constants');
const { cmd } = require('./mentions');
const { activeWarnings, getConfig, saveConfig } = require('./db');
const { deliverLog, formatDuration, hasCommandPermission, logChange, logChannelProblems, parseDuration } = require('./helpers');
const P = require('./paths');
const R = require('./reasons');

const EPH = [MessageFlags.Ephemeral], BLUE = '#5865F2';
const TABS = [['lv', 'Levels'], ['es', 'Escalation'], ['rs', 'Reasons'], ['pa', 'Paths']];
const trim = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '\u2026' : String(s));
const cid = (...parts) => parts.filter(x => x !== undefined && x !== null).join(':');
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const reject = (interaction, text) => interaction.reply({ content: text, flags: EPH });
const input = (id, label, { style = TextInputStyle.Short, required = true, placeholder, value, max = 100 } = {}) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max);
    if (placeholder) t.setPlaceholder(placeholder); if (value !== undefined && value !== null && value !== '') t.setValue(String(value).slice(0, max)); return row(t);
};
const modal = (id, title, ...inputs) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...inputs);
// Joins lines but never exceeds `max` characters (an embed description may hold 4096), ending with "...and N more" when cut.
function listText(lines, max = 3000) {
    const out = []; let used = 0;
    for (let i = 0; i < lines.length; i++) {
        const need = lines[i].length + 1;
        if (used + need > max - 24) { out.push(`\u2026and ${lines.length - i} more`); break; }
        out.push(lines[i]); used += need;
    }
    return out.join('\n');
}
const durationText = d => formatDuration(d.days, d.hours, d.minutes, d.seconds, d.isForever);

// ══ Warnings panel ═══════════════════════════════════════════════════════════

function levelLines(path) {
    const nums = Object.keys(path.levels).map(Number).sort((a, b) => a - b);
    if (!nums.length) return 'No levels yet. Press **Add warning level** to create the first one.';
    return listText(nums.map(n => {
        const l = path.levels[n];
        if (l.isTimeoutLevel) return `**Level ${n}** (timeout step only): ${l.timeoutDisplay || 'timeout'}`;
        return `**${P.levelLabel(path, n)}**: <@&${l.roleId}> for **${l.durationDisplay || 'Unknown'}**`;
    }));
}

function ruleLines(path) {
    const esc = path.escalation ?? {}, lines = [];
    for (const [lvl, thr] of Object.entries(esc.thresholds ?? {}).sort((a, b) => a[0] - b[0])) lines.push(`**${thr}x** Level ${lvl} \u2192 Level ${Number(lvl) + 1}`);
    for (const [tgt, t] of Object.entries(esc.timeouts ?? {}).sort((a, b) => a[0] - b[0])) lines.push(`**${t.threshold}x** Level ${Number(tgt) - 1} \u2192 Level ${tgt} + **${t.durationDisplay}** timeout`);
    if (esc.cap != null) lines.push(`Level cap: **${esc.cap}**`);
    return lines.length ? listText(lines) : 'No escalation rules. Press **Add rule** to create one.';
}

async function renderWarnings(guild, pathId, tab = 'lv', opts = {}) {
    const g = guild.id, cfg = await getConfig(g), path = P.getPath(cfg, pathId), multi = P.multiPath(cfg), p = path.id;
    const e = new EmbedBuilder().setColor(BLUE).setTitle(`\u2699\uFE0F Warning Config${multi ? `: ${P.pathLabel(path)}` : ''}`).setTimestamp();
    const note = opts.note ? opts.note + '\n\n' : '';
    const tabRow = row(...TABS.map(([t, label]) => button(cid('cw', g, p, t, 'view'), label, t === tab ? ButtonStyle.Primary : ButtonStyle.Secondary)));
    const pathRow = multi && tab !== 'pa' && tab !== 'rs' ? [row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, tab, 'path')).setPlaceholder('Switch path\u2026').addOptions(P.pathList(cfg).map(x => ({ label: trim(P.pathLabel(x), 100), value: x.id, default: x.id === p }))))] : [];
    let rows = [tabRow, ...pathRow];

    if (tab === 'lv' && opts.pickRole) {
        e.setDescription(`${note}Pick the role this warning level will give, or press **Create a new role** to make one now. Next you enter the level number, its name and how long it lasts. Entering a number that already exists replaces that level.`);
        return { embeds: [e], components: [row(new RoleSelectMenuBuilder().setCustomId(cid('cw', g, p, 'lv', 'role')).setPlaceholder('Select the warning role\u2026').setMinValues(1).setMaxValues(1)), row(button(cid('cw', g, p, 'lv', 'newrole'), 'Create a new role', ButtonStyle.Success), button(cid('cw', g, p, 'lv', 'view'), 'Cancel', ButtonStyle.Danger))] };
    }
    if (tab === 'lv' && opts.pickRename) {
        const nums = P.warnableLevels(path);
        e.setDescription(`${note}Pick the level to rename. Its role and duration stay as they are.`);
        return { embeds: [e], components: [row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, 'lv', 'renpick')).setPlaceholder('Choose a level\u2026').addOptions(nums.slice(0, 25).map(n => ({ label: trim(P.levelLabel(path, n), 100), description: trim(path.levels[n].roleName || 'role', 100), value: `${n}` })))), row(button(cid('cw', g, p, 'lv', 'view'), 'Cancel', ButtonStyle.Danger))] };
    }
    if (tab === 'lv') {
        const nums = Object.keys(path.levels).map(Number).sort((a, b) => a - b), warnable = P.warnableLevels(path), unnamed = warnable.some(n => !path.levels[n].name);
        e.setDescription(`${note}${path.description ? `*${path.description}*\n\n` : ''}${levelLines(path)}${unnamed ? '\n\nA level without a name shows as just its number. Press **Rename level** to name it.' : ''}`);
        rows.push(row(button(cid('cw', g, p, 'lv', 'add'), 'Add warning level', ButtonStyle.Success), button(cid('cw', g, p, 'lv', 'ren'), 'Rename level', ButtonStyle.Secondary, !warnable.length)));
        if (nums.length) rows.push(row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, 'lv', 'rm')).setPlaceholder('Remove a level\u2026').addOptions(nums.slice(0, 25).map(n => ({ label: trim(P.levelLabel(path, n), 100), description: trim(path.levels[n].isTimeoutLevel ? 'Timeout step' : path.levels[n].roleName || 'role', 100), value: `${n}` })))));
    } else if (tab === 'es') {
        e.setDescription(`${note}Rules for **${path.name}**. Only this path's warnings count toward them.\n\n${ruleLines(path)}`);
        rows.push(row(button(cid('cw', g, p, 'es', 'addrule'), 'Add rule', ButtonStyle.Success), button(cid('cw', g, p, 'es', 'cap'), 'Set level cap')));
        const rules = [...Object.entries(path.escalation.thresholds ?? {}).map(([l, t]) => ({ label: `${t}x Level ${l} to Level ${Number(l) + 1}`, value: `t:${l}` })), ...Object.entries(path.escalation.timeouts ?? {}).map(([tg, t]) => ({ label: `${t.threshold}x Level ${Number(tg) - 1} to Level ${tg} + ${t.durationDisplay} timeout`, value: `o:${tg}` }))];
        if (rules.length) rows.push(row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, 'es', 'rm')).setPlaceholder('Remove a rule\u2026').addOptions(rules.slice(0, 25).map(r => ({ ...r, label: trim(r.label, 100) })))));
    } else if (tab === 'rs') {
        const list = R.reasonList(cfg);
        e.setDescription(`${note}Premade reasons for the whole server (${list.length} of ${MAX_REASONS}). Moderators can pick one in the warning guide, or find them as suggestions in the \`reason\` option of ${cmd('warning give')}, ${cmd('timeout give')}, ${cmd('kick')} and ${cmd('ban give')}. Typing your own text always works too.\n\n${list.length ? listText(list.map((r, i) => `${i + 1}. ${r.text}`)) : 'No reasons yet. Press **Add reasons**.'}`);
        rows.push(row(button(cid('cw', g, p, 'rs', 'add'), 'Add reasons', ButtonStyle.Success, list.length >= MAX_REASONS)));
        if (list.length) {
            rows.push(row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, 'rs', 'edit')).setPlaceholder('Edit a reason\u2026').addOptions(list.slice(0, 25).map(r => ({ label: trim(r.text, 100), value: r.id })))));
            rows.push(row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, 'rs', 'rm')).setPlaceholder('Remove a reason\u2026').addOptions(list.slice(0, 25).map(r => ({ label: trim(r.text, 100), value: r.id })))));
        }
    } else {
        const all = P.pathList(cfg);
        if (opts.confirmRemove && P.getPaths(cfg)[opts.confirmRemove]) {
            const target = P.getPath(cfg, opts.confirmRemove);
            e.setDescription(`${note}Remove **${P.pathLabel(target)}**? Its ${Object.keys(target.levels).length} levels and escalation rules are deleted. This cannot be undone.`);
            return { embeds: [e], components: [tabRow, row(button(cid('cw', g, p, 'pa', 'rmdo', target.id), 'Remove path', ButtonStyle.Danger), button(cid('cw', g, p, 'pa', 'cancel'), 'Cancel'))] }; // not 'view': that id belongs to the Paths tab button on this same screen, and Discord rejects duplicates
        }
        const active = id => [...activeWarnings.values()].filter(w => w.guildId === g && P.warningPathId(w, cfg) === id).length;
        e.setDescription(`${note}Each path is its own ladder with separate levels and escalation. Strikes never count across paths. (${all.length} of ${MAX_PATHS})\n\n${listText(all.map(x => `${x.id === p ? '\u25B6 ' : ''}${P.pathLabel(x)} \`${x.id}\`: ${Object.keys(x.levels).length} levels, ${active(x.id)} active warnings`))}`);
        rows.push(row(button(cid('cw', g, p, 'pa', 'new'), 'Add path', ButtonStyle.Success, all.length >= MAX_PATHS), button(cid('cw', g, p, 'pa', 'rename'), `Rename ${trim(path.name, 30)}`)));
        if (all.length > 1) rows.push(row(new StringSelectMenuBuilder().setCustomId(cid('cw', g, p, 'pa', 'rm')).setPlaceholder('Remove a path\u2026').addOptions(all.map(x => ({ label: trim(P.pathLabel(x), 100), value: x.id })))));
    }
    return { embeds: [e], components: rows };
}

const levelModal = (g, p, roleId, next) => modal(cid('cw', g, p, 'lv', 'modal', roleId), 'Add warning level',
    input('level', 'Level number', { placeholder: '1', value: next, max: 3 }),
    input('name', 'Level name', { placeholder: 'e.g. Final warning', max: LEVEL_NAME_MAX_LENGTH }),
    input('duration', 'How long it lasts', { placeholder: 'e.g. 7d, 12h, 1d12h, 30m or forever', max: 30 }));

async function handleWarnings(interaction) {
    const [, guildId, pathId, tab, action, arg] = interaction.customId.split(':'), guild = interaction.guild;
    if (!guild || guild.id !== guildId) return reject(interaction, '\u274C Invalid interaction.');
    if (!await hasCommandPermission(interaction, guildId)) return reject(interaction, '\u274C No permission.');
    const show = async (t = tab, opts = {}, p = pathId) => interaction.update(await renderWarnings(guild, p, t, opts));
    const fail = (text, t = tab) => show(t, { note: `\u274C ${text}` });
    const num = s => { const t = String(s ?? '').trim(); return /^\d+$/.test(t) ? parseInt(t, 10) : NaN; };
    const field = n => interaction.fields.getTextInputValue(n);
    const cfg = await getConfig(guildId), path = P.getPath(cfg, pathId), on = P.multiPath(cfg) ? ` on ${path.name}` : '';
    const log = (area, text) => logChange(guild, guildId, interaction.user, area, text); // every successful change goes to the mod log

    if (action === 'view' || action === 'cancel') return show();
    if (action === 'path') return show(tab, {}, interaction.values[0]);

    // ── Levels
    if (tab === 'lv') {
        if (action === 'add') return show('lv', { pickRole: true });
        if (action === 'role') {
            const role = interaction.roles.first();
            if (!role) return fail('No role selected.');
            if (role.id === guild.id) return fail('You cannot use @everyone.');
            if (role.managed) return fail('You cannot use a managed or bot role.');
            if (role.position >= guild.members.me.roles.highest.position) return fail(`My role must be above ${role} in the role list, otherwise I cannot give it out.`);
            const next = Math.max(0, ...Object.keys(path.levels).map(Number)) + 1;
            return interaction.showModal(levelModal(guildId, pathId, role.id, next));
        }
        if (action === 'modal') {
            const level = num(field('level')), dur = parseDuration(field('duration') || ''), role = guild.roles.cache.get(arg), name = P.cleanLevelName(field('name'));
            if (!(level >= 1 && level <= 100)) return fail('The level must be a whole number from 1 to 100.');
            if (!name) return fail('The level needs a name, for example Final warning.');
            if (!dur) return fail('Invalid duration. Use `7d`, `12h`, `1d12h`, `30m`, `d:h:m:s` or `forever`. Max 365 days.');
            if (!role) return fail('That role no longer exists.');
            const r = await P.setLevel(guildId, pathId, level, { name, roleId: role.id, roleName: role.name, durationMs: dur.totalMs, isForever: dur.isForever, durationDisplay: durationText(dur) });
            if (r.error) return fail(r.error);
            log('Warning levels', `Level ${level} **${name}**${on} ${r.existed ? 'updated' : 'added'}: ${role.name} for ${durationText(dur)}.`);
            return show('lv', { note: `\u2705 Level ${level} (**${name}**) ${r.existed ? 'updated' : 'added'}: ${role} for **${durationText(dur)}**.` });
        }
        // One pop-up creates the role and the level together. Everything is checked before the role is made, so a bad entry never leaves a stray role behind.
        if (action === 'newrole') {
            if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return fail('I need the "Manage Roles" permission to create a role. Give it to me, or pick an existing role.');
            const next = Math.max(0, ...Object.keys(path.levels).map(Number)) + 1;
            return interaction.showModal(modal(cid('cw', guildId, pathId, 'lv', 'newmodal'), 'New warning level and role',
                input('level', 'Level number', { placeholder: '1', value: next, max: 3 }),
                input('name', 'Level name', { placeholder: 'e.g. Final warning', max: LEVEL_NAME_MAX_LENGTH }),
                input('duration', 'How long it lasts', { placeholder: 'e.g. 7d, 12h, 1d12h, 30m or forever', max: 30 }),
                input('rolename', 'Name of the new role', { placeholder: 'e.g. Warning 1', value: `Warning ${next}`, max: 100 }),
                input('color', 'Role color (optional)', { required: false, placeholder: 'e.g. #E67E22', max: 7 })));
        }
        if (action === 'newmodal') {
            const level = num(field('level')), dur = parseDuration(field('duration') || ''), name = P.cleanLevelName(field('name')), roleName = field('rolename').replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 100), colorText = field('color').trim();
            if (!(level >= 1 && level <= 100)) return fail('The level must be a whole number from 1 to 100.');
            if (!name) return fail('The level needs a name, for example Final warning.');
            if (!dur) return fail('Invalid duration. Use `7d`, `12h`, `1d12h`, `30m`, `d:h:m:s` or `forever`. Max 365 days.');
            if (!roleName) return fail('The new role needs a name.');
            if (colorText && !/^#?[0-9a-fA-F]{6}$/.test(colorText)) return fail('The color must look like `#E67E22`, or be left empty.');
            if (P.nameTaken(path, name, level)) return fail(`A level called **${name}** already exists on this path. Names must be different.`);
            if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return fail('I need the "Manage Roles" permission to create a role.');
            await interaction.deferUpdate(); // creating a role talks to Discord, so the click is acknowledged first
            const finish = async o => interaction.editReply(await renderWarnings(guild, pathId, 'lv', o));
            let role; try { role = await guild.roles.create({ name: roleName, ...(colorText ? { color: parseInt(colorText.replace('#', ''), 16) } : {}), mentionable: false, permissions: [], reason: `Warning level created by ${interaction.user.tag}` }); }
            catch (e) { return finish({ note: `\u274C Could not create the role: ${e.message}` }); }
            const r = await P.setLevel(guildId, pathId, level, { name, roleId: role.id, roleName: role.name, durationMs: dur.totalMs, isForever: dur.isForever, durationDisplay: durationText(dur) });
            if (r.error) { await role.delete('The warning level could not be saved').catch(() => {}); return finish({ note: `\u274C ${r.error}` }); }
            log('Warning levels', `Role **${role.name}** created, and level ${level} **${name}**${on} ${r.existed ? 'updated' : 'added'}: ${durationText(dur)}.`);
            return finish({ note: `\u2705 Created ${role} and ${r.existed ? 'updated' : 'added'} level ${level} (**${name}**): **${durationText(dur)}**. Its position is just below my highest role, so I can hand it out.` });
        }
        if (action === 'ren') return show('lv', { pickRename: true });
        if (action === 'renpick') {
            const n = Number(interaction.values[0]), l = path.levels[n];
            if (!l || l.isTimeoutLevel) return fail('That level no longer exists.');
            return interaction.showModal(modal(cid('cw', guildId, pathId, 'lv', 'renmodal', n), `Rename level ${n}`, input('name', 'Level name', { value: l.name, placeholder: 'e.g. Final warning', max: LEVEL_NAME_MAX_LENGTH })));
        }
        if (action === 'renmodal') {
            const n = Number(arg), r = await P.renameLevel(guildId, pathId, n, field('name'));
            if (r.error) return fail(r.error);
            log('Warning levels', `Level ${n}${on} renamed from ${r.before ? `**${r.before}**` : 'no name'} to **${r.name}**.`);
            return show('lv', { note: `\u2705 Level ${n} is now called **${r.name}**.` });
        }
        if (action === 'rm') {
            const level = Number(interaction.values[0]), label = P.levelLabel(path, level), r = await P.removeLevel(guildId, pathId, level);
            if (r.error) return fail(r.error);
            log('Warning levels', `${label}${on} removed.${r.removed.length ? ` Escalation rules removed with it: ${r.removed.join(', ')}.` : ''}`);
            return show('lv', { note: `\u2705 ${label} removed.${r.removed.length ? ` Escalation rules removed with it: ${r.removed.join(', ')}.` : ''}` });
        }
    }

    // ── Escalation
    if (tab === 'es') {
        if (action === 'addrule') return interaction.showModal(modal(cid('cw', guildId, pathId, 'es', 'rulemodal'), 'Add escalation rule',
            input('level', 'From level', { placeholder: 'e.g. 1', max: 3 }), input('threshold', 'Warnings needed (2 to 50)', { placeholder: 'e.g. 3', max: 2 }),
            input('timeout', 'Also time them out for (optional)', { required: false, placeholder: 'e.g. 1h or 1d. Leave empty for none', max: 20 })));
        if (action === 'rulemodal') {
            const level = num(field('level')), threshold = num(field('threshold')), tStr = field('timeout').trim();
            let timeout = null;
            if (tStr) {
                const d = parseDuration(tStr);
                if (!d || d.isForever) return fail('Invalid timeout length.');
                if (d.totalMs > MAX_TIMEOUT_MS) return fail('Timeouts cannot exceed 28 days.');
                timeout = { ms: d.totalMs, display: formatDuration(d.days, d.hours, d.minutes, d.seconds) };
            }
            const r = await P.addRule(guildId, pathId, { level, threshold, timeout });
            if (r.error) return fail(r.error);
            const text = `**${threshold}x** Level ${level} \u2192 Level ${r.target}${timeout ? ` + **${timeout.display}** timeout` : ''}`;
            log('Escalation', `Rule added${on}: ${text}.`);
            return show('es', { note: `\u2705 ${text}.` });
        }
        if (action === 'cap') return interaction.showModal(modal(cid('cw', guildId, pathId, 'es', 'capmodal'), 'Set level cap',
            input('cap', 'Highest level escalation can reach', { required: false, placeholder: 'Leave empty to remove the cap', value: path.escalation.cap, max: 3 })));
        if (action === 'capmodal') {
            const raw = field('cap').trim(), cap = raw ? num(raw) : null;
            const r = await P.setCap(guildId, pathId, Number.isNaN(cap) ? -1 : cap);
            if (r.error) return fail(r.error);
            log('Escalation', cap === null ? `Level cap removed${on}.` : `Level cap set to ${cap}${on}.`);
            return show('es', { note: cap === null ? '\u2705 Level cap removed.' : `\u2705 Level cap set to **${cap}**.` });
        }
        if (action === 'rm') {
            const [kind, level] = interaction.values[0].split(':'), r = await P.removeRule(guildId, pathId, kind, Number(level));
            if (r.error) return fail(r.error);
            log('Escalation', `An escalation rule was removed${on}.`);
            return show('es', { note: '\u2705 Rule removed.' });
        }
    }

    // ── Reasons (server-wide, so the path in the id does not matter here)
    if (tab === 'rs') {
        if (action === 'add') return interaction.showModal(modal(cid('cw', guildId, pathId, 'rs', 'addmodal'), 'Add reasons',
            input('reasons', 'One reason per line', { style: TextInputStyle.Paragraph, placeholder: 'Spamming\nHarassing other members', max: 2000 })));
        if (action === 'addmodal') {
            const r = await R.addReasons(guildId, field('reasons').split(/\r?\n/));
            if (r.error) return fail(r.error);
            const extra = `${r.skipped.length ? ` ${r.skipped.length} already existed.` : ''}${r.full ? ` ${r.full} did not fit (limit ${MAX_REASONS}).` : ''}`;
            log('Reasons', `Added ${r.added.length === 1 ? 'a reason' : `${r.added.length} reasons`}: ${r.added.map(t => `"${t}"`).join(', ')}.`);
            return show('rs', { note: `\u2705 Added ${r.added.length} reason${r.added.length === 1 ? '' : 's'}.${extra}` });
        }
        if (action === 'edit') {
            const found = R.reasonList(cfg).find(x => x.id === interaction.values[0]);
            if (!found) return fail('That reason no longer exists.');
            return interaction.showModal(modal(cid('cw', guildId, pathId, 'rs', 'editmodal', found.id), 'Edit reason', input('text', 'Reason', { value: found.text, max: REASON_MAX_LENGTH })));
        }
        if (action === 'editmodal') {
            const r = await R.editReason(guildId, arg, field('text'));
            if (r.error) return fail(r.error);
            log('Reasons', `Reason "${r.before}" changed to "${r.text}".`);
            return show('rs', { note: '\u2705 Reason updated.' });
        }
        if (action === 'rm') {
            const r = await R.removeReason(guildId, interaction.values[0]);
            if (r.error) return fail(r.error);
            log('Reasons', `Reason "${r.text}" removed.`);
            return show('rs', { note: '\u2705 Reason removed.' });
        }
    }

    // ── Paths
    if (tab === 'pa') {
        if (action === 'new') return interaction.showModal(modal(cid('cw', guildId, pathId, 'pa', 'newmodal'), 'Add warning path',
            input('name', 'Path name', { placeholder: 'e.g. Tournament', max: 30 }), input('emoji', 'Emoji (optional)', { required: false, placeholder: 'e.g. \u{1F3C6}', max: 8 })));
        if (action === 'newmodal') {
            const name = field('name'), r = await P.addPath(guildId, { name, emoji: field('emoji'), description: '' });
            if (r.error) return fail(r.error);
            log('Warning paths', `Path **${P.cleanLevelName(name)}** created.`);
            return show('lv', { note: `\u2705 Path created. Add its warning levels below.` }, r.id);
        }
        if (action === 'rename') return interaction.showModal(modal(cid('cw', guildId, pathId, 'pa', 'renmodal'), 'Rename path',
            input('name', 'Path name', { value: path.name, max: 30 }), input('emoji', 'Emoji (optional)', { required: false, value: path.emoji, max: 8 })));
        if (action === 'renmodal') {
            const before = path.name, r = await P.renamePath(guildId, pathId, { name: field('name'), emoji: field('emoji') });
            if (r.error) return fail(r.error);
            log('Warning paths', `Path **${before}** renamed to **${P.getPath(await getConfig(guildId), pathId).name}**.`);
            return show('pa', { note: '\u2705 Path renamed.' });
        }
        if (action === 'rm') return show('pa', { confirmRemove: interaction.values[0] });
        if (action === 'rmdo') {
            const gone = P.getPaths(cfg)[arg]?.name, r = await P.removePath(guildId, arg);
            if (r.error) return show('pa', { note: `\u274C ${r.error}` });
            log('Warning paths', `Path **${gone}** removed.`);
            return show('pa', { note: '\u2705 Path removed.' }, arg === pathId ? undefined : pathId);
        }
    }
}

// ══ Settings panel ═══════════════════════════════════════════════════════════

async function renderSettings(guild, note = null) {
    const g = guild.id, cfg = await getConfig(g), dm = cfg.warnDm !== false;
    const e = new EmbedBuilder().setColor(BLUE).setTitle('\u2699\uFE0F Server Settings').setTimestamp()
        .setDescription(`${note ? note + '\n\n' : ''}Changes apply right away.`)
        .addFields({ name: 'Access role', value: cfg.accessRoleId ? `<@&${cfg.accessRoleId}> can use the moderation commands. Administrators always can.` : 'Administrators only. No role is set.' },
            { name: 'Mod-log channel', value: cfg.logChannelId ? `<#${cfg.logChannelId}>` : 'Not set. Mod actions are not logged anywhere.' },
            { name: 'DM notifications', value: dm ? 'On. Members are messaged about warnings, scam removals and spam removals.' : 'Off. Members are not messaged.' });
    const issues = logChannelProblems(guild, cfg);
    if (issues.length) e.addFields({ name: '\u26A0\uFE0F Needs attention', value: issues.map(i => `\u2022 ${i}`).join('\n').slice(0, 1024) });
    const roleMenu = new RoleSelectMenuBuilder().setCustomId(cid('cs', g, 'access')).setPlaceholder('Set the access role\u2026').setMinValues(1).setMaxValues(1);
    if (cfg.accessRoleId && guild.roles.cache.has(cfg.accessRoleId)) roleMenu.setDefaultRoles(cfg.accessRoleId);
    const chanMenu = new ChannelSelectMenuBuilder().setCustomId(cid('cs', g, 'log')).setPlaceholder('Set the mod-log channel\u2026').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1);
    if (cfg.logChannelId && guild.channels.cache.has(cfg.logChannelId)) chanMenu.setDefaultChannels(cfg.logChannelId);
    return { embeds: [e], components: [row(roleMenu), row(chanMenu), row(
        button(cid('cs', g, 'dm'), `DM notifications: ${dm ? 'On' : 'Off'}`, dm ? ButtonStyle.Success : ButtonStyle.Secondary),
        button(cid('cs', g, 'clearrole'), 'Clear access role', ButtonStyle.Secondary, !cfg.accessRoleId),
        button(cid('cs', g, 'clearlog'), 'Remove log channel', ButtonStyle.Danger, !cfg.logChannelId),
        button(cid('cs', g, 'logtest'), 'Send test log', ButtonStyle.Secondary, !cfg.logChannelId),
        button(cid('cs', g, 'view'), 'Refresh'))] };
}

async function handleSettings(interaction) {
    const [, guildId, action] = interaction.customId.split(':'), guild = interaction.guild;
    if (!guild || guild.id !== guildId) return reject(interaction, '\u274C Invalid interaction.');
    if (!await hasCommandPermission(interaction, guildId)) return reject(interaction, '\u274C No permission.');
    const show = async note => interaction.update(await renderSettings(guild, note)), cfg = await getConfig(guildId);
    const log = text => logChange(guild, guildId, interaction.user, 'Server settings', text); // every change goes to the mod log

    if (action === 'view') return show();
    if (action === 'access') {
        const role = interaction.roles.first();
        if (!role) return show('\u274C No role selected.');
        if (role.id === guildId) return show('\u274C You cannot use @everyone.');
        if (role.managed) return show('\u274C You cannot use a managed or bot role.');
        cfg.accessRoleId = role.id; saveConfig(guildId, cfg); log(`Access role set to ${role.name}.`);
        return show(`\u2705 Members with ${role} can now use the moderation commands.`);
    }
    if (action === 'clearrole') { delete cfg.accessRoleId; saveConfig(guildId, cfg); log('Access role cleared. Only administrators have access now.'); return show('\u2705 Access role cleared. Only administrators have access now.'); }
    if (action === 'log') {
        const channel = interaction.channels.first();
        if (!channel) return show('\u274C No channel selected.');
        cfg.logChannelId = channel.id; cfg.supportLinkAnnounced = true; saveConfig(guildId, cfg);
        // Posting once right away shows whether I can really write there, instead of finding out on the first real entry.
        await interaction.deferUpdate();
        const sent = await deliverLog(guild, guildId, { content: `\u{1F4CC} **Join my Support Server:** ${SUPPORT_SERVER_URL}` }, { report: false });
        if (!sent.error) log(`Mod-log channel set to ${channel}.`);
        return interaction.editReply(await renderSettings(guild, sent.error ? `\u26A0\uFE0F Saved ${channel}, but ${sent.error}. Fix that, then press **Send test log**.` : `\u2705 Mod actions are now logged to ${channel}.`));
    }
    if (action === 'clearlog') { await log('Mod-log channel removed. Mod actions are no longer logged.'); delete cfg.logChannelId; saveConfig(guildId, cfg); return show('\u2705 Mod-log channel removed.'); }
    if (action === 'logtest') {
        await interaction.deferUpdate();
        const test = new EmbedBuilder().setColor('#ff0000').setTitle('Mod Log Test').setTimestamp().addFields({ name: 'Sent by', value: `${interaction.user}`, inline: true }, { name: 'Result', value: 'If you can read this, mod actions will be logged here.' });
        const sent = await deliverLog(guild, guildId, { embeds: [test] }, { report: false });
        return interaction.editReply(await renderSettings(guild, sent.error ? `\u274C The test failed: ${sent.error}.` : sent.skipped ? `\u274C ${sent.skipped}` : '\u2705 Test entry posted in the mod-log channel.'));
    }
    if (action === 'dm') { cfg.warnDm = cfg.warnDm === false; saveConfig(guildId, cfg); log(`DM notifications turned ${cfg.warnDm ? 'on' : 'off'}.`); return show(`\u2705 DM notifications are now ${cfg.warnDm ? 'on' : 'off'}.`); }
}

// ══ Entry points ═════════════════════════════════════════════════════════════

const openWarnings = async (ctx, { pathId, tab = 'lv' } = {}) => ctx.reply({ ...(await renderWarnings(ctx.interaction.guild, pathId, tab)), flags: EPH });
const openSettings = async ctx => ctx.reply({ ...(await renderSettings(ctx.interaction.guild)), flags: EPH });

module.exports = { handleSettings, handleWarnings, openSettings, openWarnings, renderSettings, renderWarnings };
