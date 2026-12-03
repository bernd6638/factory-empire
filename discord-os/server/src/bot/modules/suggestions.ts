import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type GuildMember,
} from 'discord.js';
import type { Suggestion } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { SUGGESTION_STATUS, approval, suggestionDecisionSchema, type SuggestionStatusKey } from '../../shared/engage';
import type { BotContext, BotModule } from '../core/types';
import { embed, success, truncate } from '../utils/embeds';
import { getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

type Cfg = ModuleConfig<'suggestions'>;
const dirty = new Set<number>();
const lastSubmit = new Map<string, number>();

export function canReview(m: GuildMember, cfg: Cfg) {
  return m.permissions.has(PermissionFlagsBits.ManageGuild) || cfg.reviewRoleIds.some((r) => m.roles.cache.has(r));
}

function buildMessage(s: Suggestion, cfg: Cfg, author?: { name: string; icon: string }) {
  const st = SUGGESTION_STATUS[s.status as SuggestionStatusKey];
  const pct = approval(s.up, s.down);
  const e = embed(st.color)
    .setTitle(`💡 Vorschlag #${s.number}`)
    .setDescription(truncate(s.content, 4000))
    .addFields(
      { name: 'Status', value: `${st.emoji} ${st.label}`, inline: true },
      { name: 'Stimmen', value: `👍 ${s.up} · 👎 ${s.down}${pct !== null ? ` (${pct} % dafür)` : ''}`, inline: true },
    )
    .setTimestamp(s.createdAt);
  if (!cfg.anonymous && author) e.setAuthor({ name: author.name, iconURL: author.icon });
  if (s.response) e.addFields({ name: s.reviewerId ? 'Antwort des Teams' : 'Antwort', value: truncate(s.response, 1000) });
  const final = s.status === 'DENIED' || s.status === 'IMPLEMENTED';
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`sugg:up:${s.id}`).setEmoji('👍').setLabel(String(s.up)).setStyle(ButtonStyle.Success).setDisabled(final),
    new ButtonBuilder().setCustomId(`sugg:down:${s.id}`).setEmoji('👎').setLabel(String(s.down)).setStyle(ButtonStyle.Danger).setDisabled(final),
  );
  return { embeds: [e], components: [row] };
}

async function authorOf(ctx: BotContext, s: Suggestion) {
  const guild = ctx.client.guilds.cache.get(s.guildId);
  const m = guild ? await guild.members.fetch(s.userId).catch(() => null) : null;
  if (m) return { name: m.displayName, icon: m.displayAvatarURL({ size: 64 }) };
  const u = await ctx.client.users.fetch(s.userId).catch(() => null);
  return u ? { name: u.username, icon: u.displayAvatarURL({ size: 64 }) } : undefined;
}

async function refresh(ctx: BotContext, id: number) {
  const s = await prisma.suggestion.findUnique({ where: { id } });
  if (!s?.messageId || !ctx.client.guilds.cache.has(s.guildId)) return;
  const { config } = await ctx.config.get(s.guildId, 'suggestions');
  const ch = await getSendableChannel(getGuild(ctx, s.guildId), s.channelId);
  const msg = ch ? await ch.messages.fetch(s.messageId).catch(() => null) : null;
  await msg?.edit(buildMessage(s, config, await authorOf(ctx, s))).catch(() => undefined);
}

export async function createSuggestion(ctx: BotContext, member: GuildMember, content: string) {
  const { config } = await ctx.config.get(member.guild.id, 'suggestions');
  if (!config.channelId) throw new RpcError('VALIDATION', 'Das Team hat noch keinen Vorschlags-Kanal festgelegt.');
  const key = `${member.guild.id}:${member.id}`;
  const wait = (lastSubmit.get(key) ?? 0) + config.cooldownMinutes * 60_000 - Date.now();
  if (wait > 0 && !canReview(member, config)) throw new RpcError('LIMIT', `Bitte warte noch ${Math.ceil(wait / 60_000)} Minute(n) bis zum nächsten Vorschlag.`);
  const ch = await getSendableChannel(member.guild, config.channelId);
  if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann im Vorschlags-Kanal nicht schreiben.');

  const s = await prisma.$transaction(async (tx) => {
    const last = await tx.suggestion.findFirst({ where: { guildId: member.guild.id }, orderBy: { number: 'desc' }, select: { number: true } });
    return tx.suggestion.create({ data: { guildId: member.guild.id, number: (last?.number ?? 0) + 1, userId: member.id, content, channelId: ch.id } });
  });
  const msg = await ch.send(buildMessage(s, config, { name: member.displayName, icon: member.displayAvatarURL({ size: 64 }) }));
  let threadId: string | null = null;
  if (config.threads && ch.type === ChannelType.GuildText) {
    const t = await msg.startThread({ name: truncate(`💬 #${s.number} ${content.replace(/\s+/g, ' ')}`, 90), autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek }).catch(() => null);
    threadId = t?.id ?? null;
  }
  lastSubmit.set(key, Date.now());
  const updated = await prisma.suggestion.update({ where: { id: s.id }, data: { messageId: msg.id, threadId } });
  ctx.live(member.guild.id, 'suggestion.new', { id: s.id, number: s.number, username: config.anonymous ? null : member.displayName, content: truncate(content, 160) });
  return { suggestion: updated, url: msg.url };
}

export async function decideSuggestion(ctx: BotContext, guildId: string, id: number, status: SuggestionStatusKey, response: string, reviewerId: string) {
  const s = await prisma.suggestion.findUnique({ where: { id } });
  if (!s || s.guildId !== guildId) throw new RpcError('NOT_FOUND', 'Vorschlag nicht gefunden.');
  const updated = await prisma.suggestion.update({ where: { id }, data: { status, response: response || null, reviewerId, decidedAt: status === 'PENDING' ? null : new Date() } });
  await refresh(ctx, id);
  const { config } = await ctx.config.get(guildId, 'suggestions');
  const st = SUGGESTION_STATUS[status];
  if (config.dmOnDecision && status !== 'PENDING') {
    const user = await ctx.client.users.fetch(s.userId).catch(() => null);
    const guild = ctx.client.guilds.cache.get(guildId);
    await user?.send({ embeds: [embed(st.color).setTitle(`${st.emoji} Dein Vorschlag #${s.number}: ${st.label}`).setDescription(`${truncate(s.content, 500)}${response ? `\n\n**Antwort:** ${response}` : ''}`).setFooter({ text: guild?.name ?? '' })] }).catch(() => undefined);
  }
  if (s.threadId && (status === 'DENIED' || status === 'IMPLEMENTED')) {
    const thread = await ctx.client.channels.fetch(s.threadId).catch(() => null);
    if (thread?.isThread()) await thread.setArchived(true, `Vorschlag ${st.label.toLowerCase()}`).catch(() => undefined);
  }
  ctx.live(guildId, 'suggestion.updated', { id, status });
  return updated;
}

const STATUS_CHOICES = Object.entries(SUGGESTION_STATUS).map(([value, v]) => ({ name: `${v.emoji} ${v.label}`, value }));

export const suggestionsModule: BotModule = {
  id: 'suggestions',
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('vorschlag')
        .setDescription('Reiche eine Idee für den Server ein')
        .addStringOption((o) => o.setName('idee').setDescription('Deine Idee (leer lassen für ein größeres Eingabefeld)').setMaxLength(1500))
        .toJSON(),
      async execute(i, ctx) {
        const text = i.options.getString('idee')?.trim();
        if (!text) {
          await i.showModal(
            new ModalBuilder()
              .setCustomId('sugg:modal')
              .setTitle('Neuer Vorschlag')
              .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('content').setLabel('Deine Idee').setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(1500).setRequired(true))),
          );
          return;
        }
        const res = await createSuggestion(ctx, i.member, text);
        await i.reply({ embeds: [success(`Dein Vorschlag **#${res.suggestion.number}** wurde eingereicht: ${res.url}`)], flags: MessageFlags.Ephemeral });
      },
    },
    {
      data: new SlashCommandBuilder()
        .setName('vorschlag-status')
        .setDescription('Team: Status eines Vorschlags ändern')
        .addIntegerOption((o) => o.setName('nummer').setDescription('Nummer des Vorschlags').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('status').setDescription('Neuer Status').setRequired(true).addChoices(...STATUS_CHOICES))
        .addStringOption((o) => o.setName('antwort').setDescription('Begründung / Antwort').setMaxLength(1000))
        .toJSON(),
      async execute(i, ctx) {
        const { config } = await ctx.config.get(i.guildId, 'suggestions');
        if (!canReview(i.member, config)) throw new RpcError('FORBIDDEN', 'Nur das Team darf Vorschläge bearbeiten.');
        const s = await prisma.suggestion.findUnique({ where: { guildId_number: { guildId: i.guildId, number: i.options.getInteger('nummer', true) } } });
        if (!s) throw new RpcError('NOT_FOUND', 'Vorschlag nicht gefunden.');
        const status = i.options.getString('status', true) as SuggestionStatusKey;
        await decideSuggestion(ctx, i.guildId, s.id, status, i.options.getString('antwort') ?? '', i.user.id);
        await i.reply({ embeds: [success(`Vorschlag **#${s.number}** ist jetzt: ${SUGGESTION_STATUS[status].emoji} ${SUGGESTION_STATUS[status].label}`)], flags: MessageFlags.Ephemeral });
      },
    },
  ],
  components: [
    {
      prefix: 'sugg',
      async handle(i, args, ctx) {
        if (args[0] === 'modal' && i.isModalSubmit()) {
          const res = await createSuggestion(ctx, i.member, i.fields.getTextInputValue('content').trim());
          await i.reply({ embeds: [success(`Dein Vorschlag **#${res.suggestion.number}** wurde eingereicht: ${res.url}`)], flags: MessageFlags.Ephemeral });
          return;
        }
        if (!i.isButton() || (args[0] !== 'up' && args[0] !== 'down')) return;
        const id = Number(args[1]);
        const s = Number.isInteger(id) ? await prisma.suggestion.findUnique({ where: { id } }) : null;
        if (!s || s.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Vorschlag nicht gefunden.');
        if (s.status === 'DENIED' || s.status === 'IMPLEMENTED') throw new RpcError('VALIDATION', 'Über diesen Vorschlag wurde bereits entschieden.');
        const value = args[0] === 'up' ? 1 : -1;
        const existing = await prisma.suggestionVote.findUnique({ where: { suggestionId_userId: { suggestionId: id, userId: i.user.id } } });
        let text: string;
        if (existing?.value === value) {
          await prisma.suggestionVote.delete({ where: { suggestionId_userId: { suggestionId: id, userId: i.user.id } } });
          text = 'Deine Stimme wurde entfernt.';
        } else {
          await prisma.suggestionVote.upsert({ where: { suggestionId_userId: { suggestionId: id, userId: i.user.id } }, create: { suggestionId: id, userId: i.user.id, value }, update: { value } });
          text = value === 1 ? '👍 Du bist dafür.' : '👎 Du bist dagegen.';
        }
        const [up, down] = await Promise.all([prisma.suggestionVote.count({ where: { suggestionId: id, value: 1 } }), prisma.suggestionVote.count({ where: { suggestionId: id, value: -1 } })]);
        await prisma.suggestion.update({ where: { id }, data: { up, down } });
        dirty.add(id);
        ctx.live(s.guildId, 'suggestion.vote', { id, up, down });
        await i.reply({ embeds: [success(`${text} Nochmal klicken nimmt die Stimme zurück.`)], flags: MessageFlags.Ephemeral });
      },
    },
  ],
  jobs: [
    {
      name: 'suggestions-refresh',
      intervalMs: 5_000,
      async run(ctx) {
        for (const id of [...dirty]) {
          dirty.delete(id);
          await refresh(ctx, id);
        }
      },
    },
  ],
  rpc: {
    async 'suggestion.decide'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int(), actorId: snowflake }).and(suggestionDecisionSchema), p);
      return decideSuggestion(ctx, input.guildId, input.id, input.status, input.response, input.actorId);
    },
    async 'suggestion.delete'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const s = await prisma.suggestion.findUnique({ where: { id: input.id } });
      if (!s || s.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Vorschlag nicht gefunden.');
      if (s.messageId) {
        const ch = await getSendableChannel(getGuild(ctx, s.guildId), s.channelId);
        const msg = ch ? await ch.messages.fetch(s.messageId).catch(() => null) : null;
        await msg?.delete().catch(() => undefined);
      }
      await prisma.suggestion.delete({ where: { id: s.id } });
      return { ok: true };
    },
  },
};
