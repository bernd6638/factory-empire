import { ChannelType, PermissionFlagsBits, type Guild } from 'discord.js';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { redis } from '../../shared/redis';
import { RpcError } from '../../shared/bus';
import { env } from '../../shared/env';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { dayStart } from '../../shared/duration';
import { isReportDue, percentChange, renderStatName } from '../../shared/community';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule } from '../core/types';
import { COLORS, embed } from '../utils/embeds';
import { getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';
import { loadState as countingState } from './counting';

const log = childLogger('serverstats');
type Cfg = ModuleConfig<'serverstats'>;

// ─────────────────────────── Statistik-Kanäle ───────────────────────────

export async function statVars(guild: Guild): Promise<Record<string, number | string>> {
  const cachedBots = guild.members.cache.filter((m) => m.user.bot).size;
  const bots = Math.max(cachedBots, await prisma.memberProfile.count({ where: { guildId: guild.id, bot: true, inGuild: true } }).catch(() => 0));
  const voice = guild.voiceStates.cache.filter((v) => v.channelId && !v.member?.user.bot).size;
  const onlineRaw = env().ENABLE_PRESENCE_INTENT ? guild.presences.cache.filter((p) => p.status !== 'offline').size : Number((await redis().get(`dos:online:${guild.id}`).catch(() => null)) ?? NaN);
  const today = await prisma.guildStatHour.aggregate({ where: { guildId: guild.id, hour: { gte: dayStart() } }, _sum: { messages: true } });
  const counting = await countingState(guild.id).catch(() => null);
  return {
    members: guild.memberCount,
    humans: Math.max(0, guild.memberCount - bots),
    bots,
    online: Number.isFinite(onlineRaw) ? onlineRaw : voice,
    voice,
    boosts: guild.premiumSubscriptionCount ?? 0,
    boostTier: guild.premiumTier,
    channels: guild.channels.cache.size,
    roles: Math.max(0, guild.roles.cache.size - 1),
    messagesToday: today._sum.messages ?? 0,
    record: counting?.highscore ?? 0,
  };
}

async function updateChannels(ctx: BotContext, guild: Guild, cfg: Cfg) {
  if (!cfg.channels.length) return { updated: 0, missing: [] as string[] };
  const vars = await statVars(guild);
  let updated = 0;
  const missing: string[] = [];
  for (const s of cfg.channels) {
    const ch = guild.channels.cache.get(s.channelId);
    if (!ch || ch.isThread()) {
      missing.push(s.channelId);
      continue;
    }
    const name = renderStatName(s.template, vars);
    // Discord erlaubt nur 2 Umbenennungen pro Kanal und 10 Minuten – nur ändern, wenn nötig
    if (ch.name === name || !ch.manageable) continue;
    await ch
      .setName(name, 'Statistik-Kanal')
      .then(() => updated++)
      .catch((err) => log.debug({ err: err?.message, channel: s.channelId }, 'Statistik-Kanal nicht umbenannt'));
  }
  if (updated) ctx.live(guild.id, 'serverstats.updated', { updated });
  return { updated, missing };
}

// ─────────────────────────── Wochenbericht ───────────────────────────

const DAY = 86_400_000;

export async function buildWeeklyReport(guild: Guild, cfg: Cfg, now = new Date()) {
  const end = now;
  const start = new Date(end.getTime() - 7 * DAY);
  const prevStart = new Date(start.getTime() - 7 * DAY);
  const sumHours = (from: Date, to: Date) => prisma.guildStatHour.aggregate({ where: { guildId: guild.id, hour: { gte: from, lt: to } }, _sum: { messages: true, joins: true, leaves: true, modActions: true, voiceMinutes: true } });
  const [cur, prev, top, topVoice, activeRows, prevActive, cases, giveaways, tickets, memberThen] = await Promise.all([
    sumHours(start, end),
    sumHours(prevStart, start),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId: guild.id, date: { gte: dayStart(start) } }, _sum: { messages: true }, orderBy: { _sum: { messages: 'desc' } }, take: cfg.weeklyReport.topCount }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId: guild.id, date: { gte: dayStart(start) }, voiceMinutes: { gt: 0 } }, _sum: { voiceMinutes: true }, orderBy: { _sum: { voiceMinutes: 'desc' } }, take: 3 }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId: guild.id, date: { gte: dayStart(start) }, messages: { gt: 0 } } }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId: guild.id, date: { gte: dayStart(prevStart), lt: dayStart(start) }, messages: { gt: 0 } } }),
    prisma.modCase.count({ where: { guildId: guild.id, createdAt: { gte: start } } }),
    prisma.giveaway.count({ where: { guildId: guild.id, endedAt: { gte: start }, status: 'ENDED' } }),
    prisma.ticket.count({ where: { guildId: guild.id, createdAt: { gte: start } } }),
    prisma.guildStatDay.findFirst({ where: { guildId: guild.id, date: { lte: dayStart(start) } }, orderBy: { date: 'desc' } }),
  ]);
  const c = cur._sum;
  const p = prev._sum;
  const trend = (a: number, b: number) => {
    const pc = percentChange(a, b);
    return pc === null ? '' : ` (${pc >= 0 ? '▲' : '▼'} ${Math.abs(pc)} %)`;
  };
  const growth = memberThen ? guild.memberCount - memberThen.memberCount : (c.joins ?? 0) - (c.leaves ?? 0);
  const medals = ['🥇', '🥈', '🥉', '4.', '5.', '6.', '7.', '8.', '9.', '10.'];
  const fmt = (n: number) => n.toLocaleString('de-DE');

  const e = embed(COLORS.brand)
    .setTitle(`📊 Wochenbericht · ${guild.name}`)
    .setDescription(`Zeitraum: <t:${Math.floor(start.getTime() / 1000)}:d> – <t:${Math.floor(end.getTime() / 1000)}:d>`)
    .addFields(
      { name: '💬 Nachrichten', value: `**${fmt(c.messages ?? 0)}**${trend(c.messages ?? 0, p.messages ?? 0)}`, inline: true },
      { name: '🙋 Aktive Mitglieder', value: `**${fmt(activeRows.length)}**${trend(activeRows.length, prevActive.length)}`, inline: true },
      { name: '🎙️ Voice-Minuten', value: `**${fmt(c.voiceMinutes ?? 0)}**${trend(c.voiceMinutes ?? 0, p.voiceMinutes ?? 0)}`, inline: true },
      { name: '📈 Mitglieder', value: `**${fmt(guild.memberCount)}** (${growth >= 0 ? '+' : ''}${growth})\n+${c.joins ?? 0} beigetreten · −${c.leaves ?? 0} verlassen`, inline: true },
      { name: '🛡️ Moderation', value: `${cases} Fälle · ${c.modActions ?? 0} Aktionen`, inline: true },
      { name: '🎉 Sonstiges', value: `${giveaways} Giveaways · ${tickets} Tickets`, inline: true },
    );
  if (top.length) e.addFields({ name: '🏆 Fleißigste Schreiber', value: top.map((t, i) => `${medals[i]} <@${t.userId}> – ${fmt(t._sum.messages ?? 0)}`).join('\n') });
  if (topVoice.length) e.addFields({ name: '🎧 Am meisten im Voice', value: topVoice.map((t, i) => `${medals[i]} <@${t.userId}> – ${Math.round((t._sum.voiceMinutes ?? 0) / 6) / 10} h`).join('\n') });
  e.setFooter({ text: 'Discord OS · automatischer Wochenbericht' });
  return e;
}

async function sendReport(ctx: BotContext, guild: Guild, cfg: Cfg) {
  const ch = await getSendableChannel(guild, cfg.weeklyReport.channelId);
  if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann im Berichts-Kanal nicht schreiben.');
  const e = await buildWeeklyReport(guild, cfg);
  await ch.send({ embeds: [e], allowedMentions: { parse: [] } });
  ctx.live(guild.id, 'serverstats.report', { channelId: ch.id });
}

async function tick(ctx: BotContext) {
  const rows = await prisma.guildModule.findMany({ where: { moduleKey: 'serverstats', enabled: true }, select: { guildId: true } });
  for (const { guildId } of rows) {
    const guild = ctx.client.guilds.cache.get(guildId);
    if (!guild) continue;
    const { config } = await ctx.config.get(guildId, 'serverstats');
    await updateChannels(ctx, guild, config);

    const r = config.weeklyReport;
    if (!r.enabled || !r.channelId) continue;
    const last = await prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId, moduleKey: 'serverstats', key: 'lastReport' } } });
    let due: { due: boolean; key: string };
    try {
      due = isReportDue(new Date(), r, r.timezone, (last?.value as string) ?? null);
    } catch {
      due = isReportDue(new Date(), r, 'Europe/Berlin', (last?.value as string) ?? null);
    }
    if (!due.due) continue;
    await prisma.moduleData.upsert({ where: { guildId_moduleKey_key: { guildId, moduleKey: 'serverstats', key: 'lastReport' } }, create: { guildId, moduleKey: 'serverstats', key: 'lastReport', value: due.key }, update: { value: due.key } });
    await sendReport(ctx, guild, config).catch((err) => log.warn({ err: err?.message, guildId }, 'Wochenbericht fehlgeschlagen'));
  }
}

const input = z.object({ guildId: snowflake });

export const serverstatsModule: BotModule = {
  id: 'serverstats',
  // Alle 10 Minuten (Discord-Limit für Kanal-Umbenennungen); der Wochenbericht wird in derselben Runde geprüft
  jobs: [{ name: 'serverstats', intervalMs: 10 * 60_000, initialDelayMs: 30_000, run: tick }],
  rpc: {
    async 'serverstats.preview'(p, ctx) {
      const { guildId } = parse(input, p);
      return statVars(getGuild(ctx, guildId));
    },
    async 'serverstats.refresh'(p, ctx) {
      const { guildId } = parse(input, p);
      const guild = getGuild(ctx, guildId);
      const { config } = await ctx.config.get(guildId, 'serverstats');
      return updateChannels(ctx, guild, config);
    },
    /** Legt einen gesperrten Sprachkanal als Zähler an (niemand kann beitreten). */
    async 'serverstats.create'(p, ctx) {
      const { guildId, template, categoryId } = parse(input.extend({ template: z.string().min(1).max(100), categoryId: snowflake.nullable().optional() }), p);
      const guild = getGuild(ctx, guildId);
      if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageChannels)) throw new RpcError('MISSING_PERMISSIONS', 'Dem Bot fehlt die Berechtigung „Kanäle verwalten“.');
      const { config } = await ctx.config.get(guildId, 'serverstats');
      if (config.channels.length >= 10) throw new RpcError('LIMIT', 'Maximal 10 Statistik-Kanäle.');
      const name = renderStatName(template, await statVars(guild));
      const ch = await guild.channels.create({
        name,
        type: ChannelType.GuildVoice,
        parent: categoryId ?? undefined,
        permissionOverwrites: [
          { id: guild.id, deny: [PermissionFlagsBits.Connect] },
          { id: guild.members.me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
        ],
        reason: 'Statistik-Kanal (Discord OS)',
      });
      await ctx.config.patch(guildId, 'serverstats', (c) => {
        c.channels.push({ channelId: ch.id, template });
      });
      return { channelId: ch.id, name };
    },
    async 'serverstats.report'(p, ctx) {
      const { guildId } = parse(input, p);
      const guild = getGuild(ctx, guildId);
      const { config } = await ctx.config.get(guildId, 'serverstats');
      if (!config.weeklyReport.channelId) throw new RpcError('VALIDATION', 'Bitte zuerst einen Kanal für den Bericht wählen und speichern.');
      await sendReport(ctx, guild, config);
      return { ok: true };
    },
  },
};
