import { z } from 'zod';
import { defaultPing, pingAllowed, pingSchema, pingText, type Ping } from '../../shared/ping';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake } from '../../shared/modules';
import { zonedParts } from '../../shared/community';
import { computeRecap, periodKey, previousPeriod, type Recap, type RecapPeriod, type RecapPerson } from '../../shared/recap';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule } from '../core/types';
import { embed } from '../utils/embeds';
import { getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

const log = childLogger('recap');
const fmt = (n: number) => n.toLocaleString('de-DE');
const hoursOf = (min: number) => (min >= 600 ? `${fmt(Math.round(min / 60))} h` : `${Math.round((min / 60) * 10) / 10} h`);
const medals = ['🥇', '🥈', '🥉', '4.', '5.'];

function trend(v: number | null) {
  return v === null ? '' : ` ${v >= 0 ? '📈' : '📉'} ${v >= 0 ? '+' : ''}${v} %`;
}

function list(people: RecapPerson[], unit: (v: number) => string) {
  return people.map((p, i) => `${medals[i]} <@${p.userId}> – ${unit(p.value)}`).join('\n');
}

export function buildRecapEmbeds(r: Recap, guildName: string) {
  const title = r.kind === 'year' ? `🎆 ${guildName} – Jahresrückblick ${r.label}` : `🎉 ${guildName} – Rückblick ${r.label}`;
  const main = embed(r.kind === 'year' ? 0xa855f7 : 0x5865ff)
    .setTitle(title)
    .setDescription(`## ${r.personality.emoji} Ihr seid: ${r.personality.title}\n${r.personality.text}`)
    .addFields(
      { name: '💬 Nachrichten', value: `**${fmt(r.totals.messages)}**${trend(r.trend.messages)}`, inline: true },
      { name: '🙋 Aktive Mitglieder', value: `**${fmt(r.totals.activeMembers)}**${trend(r.trend.activeMembers)}`, inline: true },
      { name: '🎙️ Zeit im Voice', value: `**${hoursOf(r.totals.voiceMinutes)}**`, inline: true },
      { name: '📥 Neu dabei', value: `**${fmt(r.totals.joins)}** beigetreten${r.members.start !== null && r.members.end !== null ? `\n${fmt(r.members.start)} → ${fmt(r.members.end)} Mitglieder` : ''}`, inline: true },
    );
  if (r.busiestDay) main.addFields({ name: '📅 Aktivster Tag', value: `${new Date(`${r.busiestDay.date}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}\n${fmt(r.busiestDay.messages)} Nachrichten`, inline: true });
  if (r.peakHour !== null) main.addFields({ name: '⏰ Lieblingsuhrzeit', value: `${String(r.peakHour).padStart(2, '0')}–${String((r.peakHour + 1) % 24).padStart(2, '0')} Uhr${r.favoriteWeekday ? `\nam liebsten ${r.favoriteWeekday}s` : ''}`, inline: true });

  const people = embed(r.kind === 'year' ? 0xa855f7 : 0x5865ff).setTitle('🏆 Die Stars');
  if (r.topChatters.length) people.addFields({ name: '✍️ Fleißigste Schreiber', value: list(r.topChatters, (v) => `${fmt(v)} Nachrichten`) });
  if (r.topVoice.length) people.addFields({ name: '🎧 Voice-Könige', value: list(r.topVoice, (v) => hoursOf(v)), inline: true });
  if (r.mostHelpful.length) people.addFields({ name: '💖 Hilfsbereiteste', value: list(r.mostHelpful, (v) => `${v}× Danke`), inline: true });
  if (r.topInviters.length) people.addFields({ name: '📨 Beste Einlader', value: list(r.topInviters, (v) => `${v} Einladungen`), inline: true });
  if (r.starAuthor) people.addFields({ name: '⭐ Star der Hall of Fame', value: `<@${r.starAuthor.userId}> – ${r.starAuthor.value} Sterne`, inline: true });
  const e = r.extras;
  const more = [
    e.giveaways && `🎁 ${e.giveaways} Giveaways mit ${fmt(e.giveawayEntries)} Teilnahmen`,
    e.suggestions && `💡 ${e.suggestions} Vorschläge, ${e.suggestionsApproved} angenommen`,
    e.polls && `📊 ${e.polls} Umfragen`,
    e.elections && `🗳️ ${e.elections} Wahlen`,
    e.tickets && `🎫 ${e.tickets} Tickets`,
    e.countingRecord && `🔢 Zähl-Rekord: ${fmt(e.countingRecord)}`,
  ].filter(Boolean);
  if (more.length) people.addFields({ name: '✨ Außerdem', value: more.join('\n') });
  people.setFooter({ text: 'Danke, dass ihr diesen Server zu etwas Besonderem macht! 💜' });
  return people.data.fields?.length ? [main, people] : [main];
}

export async function postRecap(ctx: BotContext, guildId: string, period: RecapPeriod, channelId?: string | null, customPing?: Ping | null) {
  const guild = getGuild(ctx, guildId);
  const { config } = await ctx.config.get(guildId, 'recap');
  const target = channelId ?? config.channelId;
  const ch = await getSendableChannel(guild, target);
  if (!ch) throw new RpcError('MISSING_PERMISSIONS', target ? 'Der Bot kann im gewählten Kanal nicht schreiben.' : 'Bitte zuerst einen Kanal für den Rückblick wählen.');
  const recap = await computeRecap(guildId, period);
  if (recap.empty) throw new RpcError('VALIDATION', `Für ${recap.label} gibt es noch keine Daten.`);
  const ping = customPing ?? defaultPing(config);
  await ch.send({ content: pingText(ping) || undefined, embeds: buildRecapEmbeds(recap, guild.name), allowedMentions: pingAllowed(ping) });
  ctx.live(guildId, 'recap.posted', { label: recap.label });
  return { ok: true, label: recap.label };
}

async function autoPost(ctx: BotContext) {
  const now = new Date();
  const local = zonedParts(now, 'Europe/Berlin');
  if (!local.dateKey.endsWith('-01')) return; // nur am 1. des Monats
  for (const guild of ctx.client.guilds.cache.values()) {
    const cfg = await ctx.config.ifEnabled(guild.id, 'recap');
    if (!cfg?.channelId || local.hour < cfg.hour) continue;
    const due: RecapPeriod[] = [];
    if (cfg.monthly) due.push(previousPeriod('month', now));
    if (cfg.yearly && local.dateKey.endsWith('-01-01')) due.push(previousPeriod('year', now));
    for (const p of due) {
      const key = periodKey(p);
      const done = await prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId: guild.id, moduleKey: 'recap', key } } });
      if (done) continue;
      await prisma.moduleData.create({ data: { guildId: guild.id, moduleKey: 'recap', key, value: now.toISOString() } });
      await postRecap(ctx, guild.id, p).catch((err) => log.info({ err: err?.message, guildId: guild.id, key }, 'Rückblick nicht gepostet'));
    }
  }
}

const periodSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('month'), year: z.number().int().min(2015).max(2100), month: z.number().int().min(1).max(12) }),
  z.object({ kind: z.literal('year'), year: z.number().int().min(2015).max(2100) }),
]);

export const recapModule: BotModule = {
  id: 'recap',
  jobs: [{ name: 'recap-auto', intervalMs: 15 * 60_000, initialDelayMs: 60_000, run: autoPost }],
  rpc: {
    async 'recap.post'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, period: periodSchema, channelId: snowflake.nullable().optional(), ping: pingSchema.nullable().optional() }), p);
      return postRecap(ctx, input.guildId, input.period, input.channelId, input.ping ?? null);
    },
  },
};

export { periodSchema };
