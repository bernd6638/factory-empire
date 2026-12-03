import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { Poll } from '@prisma/client';
import { z } from 'zod';
import { defaultPing, itemPing, pingAllowed, pingText } from '../../shared/ping';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { progressBar, tallyPoll, togglePollChoice } from '../../shared/engage';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule } from '../core/types';
import { COLORS, embed, hexToInt, success, truncate } from '../utils/embeds';
import { getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

const log = childLogger('polls');
type Cfg = ModuleConfig<'polls'>;
interface Option {
  label: string;
  emoji?: string;
}
const dirty = new Set<number>();
const LETTERS = ['🇦', '🇧', '🇨', '🇩', '🇪', '🇫', '🇬', '🇭', '🇮', '🇯'];

function optionsOf(p: Poll): Option[] {
  return Array.isArray(p.options) ? (p.options as unknown as Option[]) : [];
}

function buildMessage(p: Poll, votes: { choices: number[] }[], cfg: Cfg) {
  const opts = optionsOf(p);
  const t = tallyPoll(opts.length, votes);
  const ended = p.status === 'ENDED';
  const max = Math.max(0, ...t.counts);
  const lines = opts.map((o, i) => {
    const lead = ended && max > 0 && t.counts[i] === max ? ' 🏆' : '';
    return `${o.emoji || LETTERS[i]} **${truncate(o.label, 80)}**${lead}\n\`${progressBar(t.percents[i] ?? 0)}\` ${t.percents[i]} % · ${t.counts[i]}`;
  });
  const meta: string[] = [`👥 ${t.voters} ${t.voters === 1 ? 'Teilnehmer' : 'Teilnehmer'}`];
  if (p.maxChoices > 1) meta.push(`bis zu ${p.maxChoices} Antworten`);
  if (p.roleIds.length) meta.push(`nur ${p.roleIds.map((r) => `<@&${r}>`).join(', ')}`);
  if (p.endsAt && !ended) meta.push(`endet <t:${Math.floor(p.endsAt.getTime() / 1000)}:R>`);
  if (ended) meta.push('🔒 beendet');
  const e = embed(ended ? COLORS.muted : hexToInt(cfg.color))
    .setTitle(`📊 ${truncate(p.question, 250)}`)
    .setDescription(truncate(`${lines.join('\n\n')}\n\n${meta.join(' · ')}`, 4000))
    .setFooter({ text: `Umfrage #${p.id}${p.anonymous ? ' • anonym' : ''} • Nochmal klicken nimmt die Stimme zurück` });

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  opts.forEach((o, i) => {
    if (i % 5 === 0) rows.push(new ActionRowBuilder<ButtonBuilder>());
    const b = new ButtonBuilder().setCustomId(`poll:vote:${p.id}:${i}`).setLabel(truncate(o.label, 80)).setStyle(ButtonStyle.Secondary).setDisabled(ended).setEmoji(o.emoji || LETTERS[i]!);
    rows[rows.length - 1]!.addComponents(b);
  });
  if (!p.anonymous) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`poll:who:${p.id}`).setLabel('Wer hat was gewählt?').setEmoji('👀').setStyle(ButtonStyle.Primary)));
  return { embeds: [e], components: rows.slice(0, 5) };
}

async function refresh(ctx: BotContext, id: number) {
  const p = await prisma.poll.findUnique({ where: { id } });
  if (!p?.messageId || !ctx.client.guilds.cache.has(p.guildId)) return;
  const [{ config }, votes] = await Promise.all([ctx.config.get(p.guildId, 'polls'), prisma.pollVote.findMany({ where: { pollId: id }, select: { choices: true } })]);
  const ch = await getSendableChannel(getGuild(ctx, p.guildId), p.channelId);
  const msg = ch ? await ch.messages.fetch(p.messageId).catch(() => null) : null;
  await msg?.edit(buildMessage(p, votes, config)).catch(() => undefined);
}

export async function publishPoll(ctx: BotContext, id: number) {
  const p = await prisma.poll.findUnique({ where: { id } });
  if (!p) throw new RpcError('NOT_FOUND', 'Umfrage nicht gefunden.');
  const { config } = await ctx.config.get(p.guildId, 'polls');
  const ch = await getSendableChannel(getGuild(ctx, p.guildId), p.channelId);
  if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann in diesem Kanal nicht schreiben.');
  const ping = itemPing(p.ping, defaultPing(config));
  const msg = await ch.send({ content: pingText(ping) || undefined, ...buildMessage(p, [], config), allowedMentions: pingAllowed(ping) });
  const updated = await prisma.poll.update({ where: { id }, data: { messageId: msg.id } });
  ctx.live(p.guildId, 'poll.updated', { id, status: 'OPEN' });
  return { ...updated, url: msg.url };
}

export async function endPoll(ctx: BotContext, id: number) {
  const p = await prisma.poll.findUnique({ where: { id } });
  if (!p) throw new RpcError('NOT_FOUND', 'Umfrage nicht gefunden.');
  if (p.status === 'ENDED') throw new RpcError('VALIDATION', 'Die Umfrage ist bereits beendet.');
  const updated = await prisma.poll.update({ where: { id }, data: { status: 'ENDED', endedAt: new Date() } });
  await refresh(ctx, id);
  const votes = await prisma.pollVote.findMany({ where: { pollId: id }, select: { choices: true } });
  const opts = optionsOf(p);
  const t = tallyPoll(opts.length, votes);
  const max = Math.max(0, ...t.counts);
  const winners = opts.filter((_, i) => max > 0 && t.counts[i] === max).map((o) => `**${o.label}**`);
  const ch = await getSendableChannel(getGuild(ctx, p.guildId), p.channelId);
  await ch?.send({ content: `📊 Umfrage beendet: **${truncate(p.question, 200)}**\n${winners.length ? `${winners.length > 1 ? 'Gleichstand' : 'Gewinner'}: ${winners.join(', ')} (${max} ${max === 1 ? 'Stimme' : 'Stimmen'})` : 'Niemand hat abgestimmt.'}`, reply: p.messageId ? { messageReference: p.messageId, failIfNotExists: false } : undefined, allowedMentions: { parse: [] } }).catch(() => undefined);
  ctx.live(p.guildId, 'poll.updated', { id, status: 'ENDED' });
  return updated;
}

function canCreate(member: import('discord.js').GuildMember, cfg: Cfg) {
  return member.permissions.has(PermissionFlagsBits.ManageMessages) || cfg.creatorRoleIds.some((r) => member.roles.cache.has(r));
}

export const pollsModule: BotModule = {
  id: 'polls',
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('umfrage')
        .setDescription('Startet eine Umfrage mit Buttons und Live-Ergebnis')
        .addStringOption((o) => o.setName('frage').setDescription('Die Frage').setRequired(true).setMaxLength(300))
        .addStringOption((o) => o.setName('antworten').setDescription('Antworten, getrennt mit | (z. B. Pizza | Burger | Sushi)').setRequired(true).setMaxLength(900))
        .addNumberOption((o) => o.setName('dauer').setDescription('Dauer in Stunden (leer = ohne Ende)').setMinValue(0.1).setMaxValue(1440))
        .addIntegerOption((o) => o.setName('mehrfach').setDescription('Wie viele Antworten darf man wählen?').setMinValue(1).setMaxValue(10))
        .addBooleanOption((o) => o.setName('öffentlich').setDescription('Sichtbar machen, wer was gewählt hat'))
        .toJSON(),
      async execute(i, ctx) {
        const { config } = await ctx.config.get(i.guildId, 'polls');
        if (!canCreate(i.member, config)) throw new RpcError('FORBIDDEN', 'Du darfst keine Umfragen erstellen.');
        const options = i.options.getString('antworten', true).split('|').map((s) => s.trim()).filter(Boolean).slice(0, 10).map((label) => ({ label: label.slice(0, 80), emoji: '' }));
        if (options.length < 2) throw new RpcError('VALIDATION', 'Gib mindestens zwei Antworten an, getrennt mit |');
        const hours = i.options.getNumber('dauer');
        const p = await prisma.poll.create({
          data: {
            guildId: i.guildId,
            channelId: i.channelId,
            question: i.options.getString('frage', true),
            options,
            maxChoices: Math.min(i.options.getInteger('mehrfach') ?? 1, options.length),
            anonymous: !(i.options.getBoolean('öffentlich') ?? false),
            endsAt: hours ? new Date(Date.now() + hours * 3_600_000) : null,
            createdBy: i.user.id,
            ping: defaultPing(config),
          },
        });
        try {
          await publishPoll(ctx, p.id);
        } catch (err) {
          await prisma.poll.delete({ where: { id: p.id } });
          throw err;
        }
        await i.reply({ embeds: [success('Umfrage gestartet!')], flags: MessageFlags.Ephemeral });
      },
    },
  ],
  components: [
    {
      prefix: 'poll',
      async handle(i, args, ctx) {
        if (!i.isButton()) return;
        const id = Number(args[1]);
        const p = Number.isInteger(id) ? await prisma.poll.findUnique({ where: { id } }) : null;
        if (!p || p.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Umfrage nicht gefunden.');
        const opts = optionsOf(p);

        if (args[0] === 'who') {
          if (p.anonymous) throw new RpcError('FORBIDDEN', 'Diese Umfrage ist anonym.');
          const votes = await prisma.pollVote.findMany({ where: { pollId: id } });
          const lines = opts.map((o, idx) => {
            const users = votes.filter((v) => v.choices.includes(idx)).map((v) => `<@${v.userId}>`);
            return `${o.emoji || LETTERS[idx]} **${o.label}** (${users.length})\n${users.slice(0, 40).join(' ') || '—'}${users.length > 40 ? ' …' : ''}`;
          });
          await i.reply({ embeds: [embed(COLORS.info).setTitle('👀 Abstimmungen').setDescription(truncate(lines.join('\n\n'), 4000))], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
          return;
        }

        if (args[0] !== 'vote') return;
        if (p.status !== 'OPEN') throw new RpcError('VALIDATION', 'Die Umfrage ist beendet.');
        if (p.roleIds.length && !p.roleIds.some((r) => i.member.roles.cache.has(r))) throw new RpcError('FORBIDDEN', `Abstimmen dürfen nur: ${p.roleIds.map((r) => `<@&${r}>`).join(', ')}`);
        const choice = Number(args[2]);
        if (!Number.isInteger(choice) || choice < 0 || choice >= opts.length) return;
        const existing = await prisma.pollVote.findUnique({ where: { pollId_userId: { pollId: id, userId: i.user.id } } });
        const res = togglePollChoice(existing?.choices ?? [], choice, p.maxChoices);
        if (res.error) throw new RpcError('LIMIT', res.error);
        if (res.choices.length) await prisma.pollVote.upsert({ where: { pollId_userId: { pollId: id, userId: i.user.id } }, create: { pollId: id, userId: i.user.id, choices: res.choices }, update: { choices: res.choices } });
        else if (existing) await prisma.pollVote.delete({ where: { pollId_userId: { pollId: id, userId: i.user.id } } });
        dirty.add(id);
        ctx.live(p.guildId, 'poll.vote', { id });
        const picked = res.choices.map((c) => `**${opts[c]?.label}**`).join(', ');
        await i.reply({ embeds: [success(res.choices.length ? `Deine Wahl: ${picked}` : 'Deine Stimme wurde entfernt.')], flags: MessageFlags.Ephemeral });
      },
    },
  ],
  jobs: [
    {
      name: 'polls-tick',
      intervalMs: 5_000,
      initialDelayMs: 10_000,
      async run(ctx) {
        for (const id of [...dirty]) {
          dirty.delete(id);
          await refresh(ctx, id);
        }
        const due = await prisma.poll.findMany({ where: { status: 'OPEN', endsAt: { lte: new Date() } }, take: 10 });
        for (const p of due) {
          if (!ctx.client.guilds.cache.has(p.guildId)) continue;
          await endPoll(ctx, p.id).catch((err) => log.warn({ err: err?.message, id: p.id }, 'Umfrage nicht beendet'));
        }
      },
    },
  ],
  rpc: {
    async 'poll.publish'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const poll = await prisma.poll.findUnique({ where: { id: input.id } });
      if (!poll || poll.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Umfrage nicht gefunden.');
      return publishPoll(ctx, input.id);
    },
    async 'poll.end'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const poll = await prisma.poll.findUnique({ where: { id: input.id } });
      if (!poll || poll.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Umfrage nicht gefunden.');
      return endPoll(ctx, input.id);
    },
  },
};
