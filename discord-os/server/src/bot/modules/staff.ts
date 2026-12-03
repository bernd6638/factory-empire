import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type GuildMember,
} from 'discord.js';
import type { Application, ApplicationForm, StaffTask } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { formatMinutes, shiftMinutes } from '../../shared/engage';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule, ComponentInteraction } from '../core/types';
import { COLORS, embed, success, truncate } from '../utils/embeds';
import { botCanManageRole, getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

const log = childLogger('staff');
type Cfg = ModuleConfig<'staff'>;
interface Question {
  label: string;
  placeholder?: string;
  long?: boolean;
  required?: boolean;
}

const questionsOf = (f: ApplicationForm): Question[] => (Array.isArray(f.questions) ? (f.questions as unknown as Question[]) : []);

function isStaff(m: GuildMember, cfg: Cfg) {
  return m.permissions.has(PermissionFlagsBits.ManageGuild) || cfg.staffRoleIds.some((r) => m.roles.cache.has(r));
}
function canReview(m: GuildMember, cfg: Cfg) {
  return m.permissions.has(PermissionFlagsBits.ManageGuild) || cfg.reviewRoleIds.some((r) => m.roles.cache.has(r));
}

// ─────────────────────────── Bewerbungen ───────────────────────────

function panelMessage(f: ApplicationForm) {
  const e = embed(f.open ? COLORS.brand : COLORS.muted)
    .setTitle(`📝 Bewerbung: ${truncate(f.name, 200)}`)
    .setDescription(truncate(`${f.description ?? ''}\n\n${f.open ? 'Klicke auf den Button, um das Formular auszufüllen.' : '🔒 Bewerbungen sind derzeit geschlossen.'}`.trim(), 4000))
    .setTimestamp(null);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`app:start:${f.id}`).setLabel(f.open ? 'Jetzt bewerben' : 'Geschlossen').setEmoji('📝').setStyle(f.open ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(!f.open),
  );
  return { embeds: [e], components: [row] };
}

function reviewMessage(a: Application, f: ApplicationForm) {
  const answers = (a.answers as unknown as { question: string; answer: string }[]) ?? [];
  const color = a.status === 'ACCEPTED' ? COLORS.success : a.status === 'DENIED' ? COLORS.danger : COLORS.warning;
  const e = embed(color)
    .setTitle(`📝 ${truncate(f.name, 200)} – Bewerbung #${a.id}`)
    .setDescription(`Von <@${a.userId}>`)
    .addFields(answers.map((x) => ({ name: truncate(x.question, 256), value: truncate(x.answer || '—', 1024) })))
    .setTimestamp(a.createdAt);
  if (a.status !== 'PENDING') e.addFields({ name: a.status === 'ACCEPTED' ? '✅ Angenommen' : '❌ Abgelehnt', value: `von <@${a.reviewerId}>${a.reason ? `\n${truncate(a.reason, 900)}` : ''}` });
  const components =
    a.status === 'PENDING'
      ? [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`app:accept:${a.id}`).setLabel('Annehmen').setEmoji('✅').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`app:deny:${a.id}`).setLabel('Ablehnen').setEmoji('❌').setStyle(ButtonStyle.Danger),
          ),
        ]
      : [];
  return { embeds: [e], components, allowedMentions: { parse: [] as [] } };
}

export async function decideApplication(ctx: BotContext, id: number, accept: boolean, reviewerId: string, reason: string | null) {
  const a = await prisma.application.findUnique({ where: { id }, include: { form: true } });
  if (!a) throw new RpcError('NOT_FOUND', 'Bewerbung nicht gefunden.');
  if (a.status !== 'PENDING') throw new RpcError('VALIDATION', 'Über diese Bewerbung wurde bereits entschieden.');
  const updated = await prisma.application.update({ where: { id }, data: { status: accept ? 'ACCEPTED' : 'DENIED', reviewerId, reason, decidedAt: new Date() } });
  const guild = getGuild(ctx, a.guildId);
  const { config } = await ctx.config.get(a.guildId, 'staff');
  const notes: string[] = [];
  if (accept && a.form.acceptRoleIds.length) {
    const m = await guild.members.fetch(a.userId).catch(() => null);
    const roles = a.form.acceptRoleIds.filter((r) => botCanManageRole(guild, r));
    if (roles.length < a.form.acceptRoleIds.length) notes.push('Einige Rollen konnte der Bot nicht vergeben (Rollenhierarchie).');
    if (m && roles.length) await m.roles.add(roles, `Bewerbung #${a.id} angenommen`).catch(() => notes.push('Rollen konnten nicht vergeben werden.'));
    if (!m) notes.push('Die Person ist nicht mehr auf dem Server.');
  }
  if (a.reviewMessageId && a.form.reviewChannelId) {
    const ch = await getSendableChannel(guild, a.form.reviewChannelId);
    const msg = ch ? await ch.messages.fetch(a.reviewMessageId).catch(() => null) : null;
    await msg?.edit(reviewMessage(updated, a.form)).catch(() => undefined);
  }
  if (config.dmApplicants) {
    const user = await ctx.client.users.fetch(a.userId).catch(() => null);
    await user
      ?.send({ embeds: [embed(accept ? COLORS.success : COLORS.danger).setTitle(accept ? '🎉 Deine Bewerbung wurde angenommen!' : 'Deine Bewerbung wurde abgelehnt').setDescription(`**${a.form.name}** auf **${guild.name}**${reason ? `\n\n${reason}` : ''}`)] })
      .catch(() => undefined);
  }
  ctx.live(a.guildId, 'staff.application', { id, status: updated.status });
  return { ...updated, notes };
}

async function handleApplication(i: ComponentInteraction, args: string[], ctx: BotContext) {
  const [action, rawId] = args;
  const id = Number(rawId);
  const { config } = await ctx.config.get(i.guildId, 'staff');

  if (action === 'start' && i.isButton()) {
    const f = await prisma.applicationForm.findUnique({ where: { id } });
    if (!f || f.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Dieses Formular gibt es nicht mehr.');
    if (!f.open) throw new RpcError('VALIDATION', 'Bewerbungen sind derzeit geschlossen.');
    const last = await prisma.application.findFirst({ where: { formId: f.id, userId: i.user.id }, orderBy: { createdAt: 'desc' } });
    if (last?.status === 'PENDING') throw new RpcError('LIMIT', 'Du hast bereits eine offene Bewerbung. Bitte warte auf die Antwort.');
    if (last && f.cooldownDays && Date.now() - last.createdAt.getTime() < f.cooldownDays * 86_400_000) {
      throw new RpcError('LIMIT', `Du kannst dich erst <t:${Math.floor((last.createdAt.getTime() + f.cooldownDays * 86_400_000) / 1000)}:R> erneut bewerben.`);
    }
    const modal = new ModalBuilder().setCustomId(`app:submit:${f.id}`).setTitle(truncate(f.name, 45));
    questionsOf(f)
      .slice(0, 5)
      .forEach((q, idx) => {
        const input = new TextInputBuilder()
          .setCustomId(`q${idx}`)
          .setLabel(truncate(q.label, 45))
          .setStyle(q.long === false ? TextInputStyle.Short : TextInputStyle.Paragraph)
          .setRequired(q.required !== false)
          .setMaxLength(q.long === false ? 200 : 1024);
        if (q.placeholder) input.setPlaceholder(truncate(q.placeholder, 100));
        modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
      });
    await i.showModal(modal);
    return;
  }

  if (action === 'submit' && i.isModalSubmit()) {
    const f = await prisma.applicationForm.findUnique({ where: { id } });
    if (!f || f.guildId !== i.guildId || !f.open) throw new RpcError('VALIDATION', 'Bewerbungen sind derzeit geschlossen.');
    const answers = questionsOf(f).slice(0, 5).map((q, idx) => ({ question: q.label, answer: i.fields.getTextInputValue(`q${idx}`) ?? '' }));
    const a = await prisma.application.create({ data: { guildId: i.guildId, formId: f.id, userId: i.user.id, answers } });
    if (f.reviewChannelId) {
      const ch = await getSendableChannel(i.guild, f.reviewChannelId);
      const msg = await ch?.send(reviewMessage(a, f)).catch(() => null);
      if (msg) await prisma.application.update({ where: { id: a.id }, data: { reviewMessageId: msg.id } });
    }
    ctx.live(i.guildId, 'staff.application', { id: a.id, status: 'PENDING', isNew: true, username: i.member.displayName, form: f.name });
    await i.reply({ embeds: [success('Deine Bewerbung ist eingegangen! Das Team meldet sich bei dir.')], flags: MessageFlags.Ephemeral });
    return;
  }

  if ((action === 'accept' || action === 'deny') && i.isButton()) {
    if (!canReview(i.member, config)) throw new RpcError('FORBIDDEN', 'Du darfst Bewerbungen nicht bearbeiten.');
    if (action === 'accept') {
      const res = await decideApplication(ctx, id, true, i.user.id, null);
      await i.reply({ embeds: [success(`Bewerbung #${id} angenommen.${res.notes.length ? `\n⚠️ ${res.notes.join(' ')}` : ''}`)], flags: MessageFlags.Ephemeral });
      return;
    }
    await i.showModal(
      new ModalBuilder()
        .setCustomId(`app:denyreason:${id}`)
        .setTitle('Bewerbung ablehnen')
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('reason').setLabel('Begründung (wird per DM gesendet)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(900))),
    );
    return;
  }

  if (action === 'denyreason' && i.isModalSubmit()) {
    if (!canReview(i.member, config)) throw new RpcError('FORBIDDEN', 'Du darfst Bewerbungen nicht bearbeiten.');
    await decideApplication(ctx, id, false, i.user.id, i.fields.getTextInputValue('reason').trim() || null);
    await i.reply({ embeds: [success(`Bewerbung #${id} abgelehnt.`)], flags: MessageFlags.Ephemeral });
  }
}

// ─────────────────────────── Schichten ───────────────────────────

async function endShift(ctx: BotContext, guildId: string, userId: string, auto = false) {
  const open = await prisma.staffShift.findFirst({ where: { guildId, userId, endedAt: null } });
  if (!open) return null;
  const { config } = await ctx.config.get(guildId, 'staff');
  const now = new Date();
  const minutes = shiftMinutes(open.startedAt, now, config.autoEndHours);
  const s = await prisma.staffShift.update({ where: { id: open.id }, data: { endedAt: now, minutes, note: auto ? 'automatisch beendet' : open.note } });
  const guild = ctx.client.guilds.cache.get(guildId);
  if (guild && config.onDutyRoleId && botCanManageRole(guild, config.onDutyRoleId)) {
    const m = await guild.members.fetch(userId).catch(() => null);
    await m?.roles.remove(config.onDutyRoleId, 'Schicht beendet').catch(() => undefined);
  }
  if (guild) {
    const ch = await getSendableChannel(guild, config.shiftLogChannelId);
    await ch?.send({ content: `🔴 <@${userId}> hat die Schicht beendet (${formatMinutes(minutes)})${auto ? ' – automatisch nach Zeitlimit' : ''}.`, allowedMentions: { parse: [] } }).catch(() => undefined);
  }
  ctx.live(guildId, 'staff.shift', { userId, onDuty: false, minutes });
  return s;
}

// ─────────────────────────── Aufgaben ───────────────────────────

const PRIO = { low: '🟢 niedrig', normal: '🟡 normal', high: '🔴 hoch' } as Record<string, string>;

export async function notifyTask(ctx: BotContext, t: StaffTask, kind: 'assigned' | 'due') {
  if (!t.assigneeId) return;
  const { config } = await ctx.config.get(t.guildId, 'staff');
  if (!config.dmTasks) return;
  const guild = ctx.client.guilds.cache.get(t.guildId);
  const user = await ctx.client.users.fetch(t.assigneeId).catch(() => null);
  const e = embed(kind === 'due' ? COLORS.warning : COLORS.info)
    .setTitle(kind === 'due' ? `⏰ Aufgabe fällig: ${truncate(t.title, 200)}` : `📋 Neue Aufgabe: ${truncate(t.title, 200)}`)
    .setDescription(truncate(t.description || 'Keine Beschreibung.', 2000))
    .addFields({ name: 'Priorität', value: PRIO[t.priority] ?? t.priority, inline: true });
  if (t.dueAt) e.addFields({ name: 'Fällig', value: `<t:${Math.floor(t.dueAt.getTime() / 1000)}:R>`, inline: true });
  e.setFooter({ text: `${guild?.name ?? ''} • /aufgaben zeigt alle deine Aufgaben` });
  await user?.send({ embeds: [e] }).catch(() => undefined);
}

export const staffModule: BotModule = {
  id: 'staff',
  components: [{ prefix: 'app', handle: handleApplication }],
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('schicht')
        .setDescription('Team: Schicht beginnen, beenden oder Status anzeigen')
        .addSubcommand((s) => s.setName('start').setDescription('Schicht beginnen'))
        .addSubcommand((s) => s.setName('ende').setDescription('Schicht beenden'))
        .addSubcommand((s) => s.setName('status').setDescription('Wer ist gerade im Dienst? Deine Stunden'))
        .toJSON(),
      async execute(i, ctx) {
        const { config } = await ctx.config.get(i.guildId, 'staff');
        if (!isStaff(i.member, config)) throw new RpcError('FORBIDDEN', 'Nur für das Team.');
        const sub = i.options.getSubcommand();
        if (sub === 'start') {
          const open = await prisma.staffShift.findFirst({ where: { guildId: i.guildId, userId: i.user.id, endedAt: null } });
          if (open) throw new RpcError('VALIDATION', `Du bist seit <t:${Math.floor(open.startedAt.getTime() / 1000)}:R> im Dienst.`);
          await prisma.staffShift.create({ data: { guildId: i.guildId, userId: i.user.id } });
          if (config.onDutyRoleId && botCanManageRole(i.guild, config.onDutyRoleId)) await i.member.roles.add(config.onDutyRoleId, 'Schicht begonnen').catch(() => undefined);
          const ch = await getSendableChannel(i.guild, config.shiftLogChannelId);
          await ch?.send({ content: `🟢 <@${i.user.id}> ist jetzt im Dienst.`, allowedMentions: { parse: [] } }).catch(() => undefined);
          ctx.live(i.guildId, 'staff.shift', { userId: i.user.id, onDuty: true });
          await i.reply({ embeds: [success(`Schicht begonnen. Sie endet automatisch nach ${config.autoEndHours} Stunden.`)], flags: MessageFlags.Ephemeral });
          return;
        }
        if (sub === 'ende') {
          const s = await endShift(ctx, i.guildId, i.user.id);
          if (!s) throw new RpcError('VALIDATION', 'Du bist gerade nicht im Dienst.');
          await i.reply({ embeds: [success(`Schicht beendet: **${formatMinutes(s.minutes)}**. Danke für deinen Einsatz! 💪`)], flags: MessageFlags.Ephemeral });
          return;
        }
        const since = new Date(Date.now() - 7 * 86_400_000);
        const [onDuty, week] = await Promise.all([
          prisma.staffShift.findMany({ where: { guildId: i.guildId, endedAt: null }, orderBy: { startedAt: 'asc' } }),
          prisma.staffShift.aggregate({ where: { guildId: i.guildId, userId: i.user.id, startedAt: { gte: since } }, _sum: { minutes: true } }),
        ]);
        const e = embed(COLORS.info)
          .setTitle('🕒 Schichten')
          .addFields(
            { name: `Im Dienst (${onDuty.length})`, value: onDuty.map((s) => `🟢 <@${s.userId}> seit <t:${Math.floor(s.startedAt.getTime() / 1000)}:R>`).join('\n') || 'Niemand' },
            { name: 'Deine letzten 7 Tage', value: formatMinutes(week._sum.minutes ?? 0) },
          );
        await i.reply({ embeds: [e], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      },
    },
    {
      data: new SlashCommandBuilder()
        .setName('aufgaben')
        .setDescription('Team: Zeigt deine offenen Aufgaben')
        .addIntegerOption((o) => o.setName('erledigt').setDescription('Nummer einer Aufgabe als erledigt markieren').setMinValue(1))
        .toJSON(),
      async execute(i, ctx) {
        const { config } = await ctx.config.get(i.guildId, 'staff');
        if (!isStaff(i.member, config)) throw new RpcError('FORBIDDEN', 'Nur für das Team.');
        const doneId = i.options.getInteger('erledigt');
        if (doneId) {
          const t = await prisma.staffTask.findUnique({ where: { id: doneId } });
          if (!t || t.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Aufgabe nicht gefunden.');
          await prisma.staffTask.update({ where: { id: t.id }, data: { status: 'DONE', doneAt: new Date() } });
          ctx.live(i.guildId, 'staff.task', { id: t.id, status: 'DONE' });
          await i.reply({ embeds: [success(`Aufgabe #${t.id} „${t.title}“ ist erledigt. ✅`)], flags: MessageFlags.Ephemeral });
          return;
        }
        const tasks = await prisma.staffTask.findMany({ where: { guildId: i.guildId, assigneeId: i.user.id, status: { not: 'DONE' } }, orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }], take: 15 });
        const e = embed(COLORS.info)
          .setTitle('📋 Deine Aufgaben')
          .setDescription(tasks.length ? tasks.map((t) => `**#${t.id}** ${t.status === 'DOING' ? '🔄' : '⬜'} ${truncate(t.title, 80)} · ${PRIO[t.priority]}${t.dueAt ? ` · fällig <t:${Math.floor(t.dueAt.getTime() / 1000)}:R>` : ''}`).join('\n') : 'Keine offenen Aufgaben 🎉')
          .setFooter({ text: '/aufgaben erledigt:<Nummer> markiert eine Aufgabe als erledigt' });
        await i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
      },
    },
  ],
  jobs: [
    {
      name: 'staff-tick',
      intervalMs: 60_000,
      initialDelayMs: 25_000,
      async run(ctx) {
        // Vergessene Schichten automatisch beenden
        const open = await prisma.staffShift.findMany({ where: { endedAt: null }, take: 200 });
        for (const s of open) {
          const { config } = await ctx.config.get(s.guildId, 'staff');
          if (Date.now() - s.startedAt.getTime() >= config.autoEndHours * 3_600_000) await endShift(ctx, s.guildId, s.userId, true).catch((err) => log.warn({ err: err?.message }, 'Schicht nicht beendet'));
        }
        // Fällige Aufgaben erinnern
        const due = await prisma.staffTask.findMany({ where: { status: { not: 'DONE' }, reminded: false, dueAt: { lte: new Date() }, assigneeId: { not: null } }, take: 50 });
        for (const t of due) {
          await prisma.staffTask.update({ where: { id: t.id }, data: { reminded: true } });
          if (ctx.client.guilds.cache.has(t.guildId) && (await ctx.config.isEnabled(t.guildId, 'staff'))) await notifyTask(ctx, t, 'due');
        }
      },
    },
  ],
  rpc: {
    async 'staff.publishForm'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const f = await prisma.applicationForm.findUnique({ where: { id: input.id } });
      if (!f || f.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Formular nicht gefunden.');
      if (!f.panelChannelId) throw new RpcError('VALIDATION', 'Bitte einen Kanal für das Bewerbungs-Panel wählen.');
      const ch = await getSendableChannel(getGuild(ctx, f.guildId), f.panelChannelId);
      if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann im Panel-Kanal nicht schreiben.');
      if (f.messageId) {
        const msg = await ch.messages.fetch(f.messageId).catch(() => null);
        if (msg) {
          await msg.edit(panelMessage(f));
          return f;
        }
      }
      const msg = await ch.send(panelMessage(f));
      return prisma.applicationForm.update({ where: { id: f.id }, data: { messageId: msg.id } });
    },
    async 'staff.unpublishForm'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const f = await prisma.applicationForm.findUnique({ where: { id: input.id } });
      if (!f?.messageId || !f.panelChannelId || f.guildId !== input.guildId) return { ok: true };
      const ch = await getSendableChannel(getGuild(ctx, f.guildId), f.panelChannelId);
      const msg = ch ? await ch.messages.fetch(f.messageId).catch(() => null) : null;
      await msg?.delete().catch(() => undefined);
      return { ok: true };
    },
    async 'staff.decide'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int(), accept: z.boolean(), actorId: snowflake, reason: z.string().max(900).nullable().optional() }), p);
      const a = await prisma.application.findUnique({ where: { id: input.id } });
      if (!a || a.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Bewerbung nicht gefunden.');
      return decideApplication(ctx, input.id, input.accept, input.actorId, input.reason ?? null);
    },
    async 'staff.endShift'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, userId: snowflake }), p);
      const s = await endShift(ctx, input.guildId, input.userId);
      if (!s) throw new RpcError('VALIDATION', 'Diese Person ist nicht im Dienst.');
      return s;
    },
    async 'staff.notifyTask'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const t = await prisma.staffTask.findUnique({ where: { id: input.id } });
      if (t && t.guildId === input.guildId) await notifyTask(ctx, t, 'assigned');
      return { ok: true };
    },
  },
};
