import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
} from 'discord.js';
import type { Election, ElectionCandidate, Prisma, Resolution } from '@prisma/client';
import { z } from 'zod';
import { defaultPing, hasPing, itemPing, pingAllowed, withPing } from '../../shared/ping';
import { prisma } from '../../shared/prisma';
import { env } from '../../shared/env';
import { RpcError } from '../../shared/bus';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { resolutionOutcome, tallyElection, voterHash, type CandidateResult } from '../../shared/community';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule, ComponentInteraction } from '../core/types';
import { COLORS, embed, failure, hexToInt, success, truncate } from '../utils/embeds';
import { botCanManageRole, getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

const log = childLogger('elections');
type Cfg = ModuleConfig<'elections'>;
type ElectionFull = Election & { candidates: ElectionCandidate[] };

/** Wahlen/Beschlüsse, deren Stimmenzähler in der Nachricht aktualisiert werden muss (gebündelt im Tick). */
const dirtyElections = new Set<number>();
const dirtyResolutions = new Set<number>();

const ts = (d: Date, s: 'R' | 'f' = 'R') => `<t:${Math.floor(d.getTime() / 1000)}:${s}>`;
const hashFor = (scope: string, userId: string) => voterHash(env().ENCRYPTION_KEY, scope, userId);

function bar(part: number, total: number, width = 12) {
  const filled = total ? Math.round((part / total) * width) : 0;
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

// ─────────────────────────── Teilnahmebedingungen ───────────────────────────

export function memberEligible(m: GuildMember, roleIds: string[], minMemberDays: number, now = Date.now()): string | null {
  if (m.user.bot) return 'Bots dürfen nicht teilnehmen.';
  if (roleIds.length && !roleIds.some((r) => m.roles.cache.has(r))) return `Dafür brauchst du eine dieser Rollen: ${roleIds.map((r) => `<@&${r}>`).join(', ')}`;
  if (minMemberDays && (!m.joinedTimestamp || now - m.joinedTimestamp < minMemberDays * 86_400_000)) return `Du musst mindestens ${minMemberDays} Tage auf dem Server sein.`;
  return null;
}

// ─────────────────────────── Wahl-Nachricht ───────────────────────────

const STATUS_LABEL: Record<Election['status'], string> = { NOMINATION: '📝 Kandidatur läuft', VOTING: '🗳️ Abstimmung läuft', ENDED: '🏁 Beendet', CANCELLED: '🚫 Abgebrochen' };

function buildElectionMessage(e: ElectionFull, turnout: number, cfg: Cfg) {
  const done = e.status === 'ENDED' || e.status === 'CANCELLED';
  const em = embed(done ? COLORS.muted : hexToInt(cfg.color)).setTitle(`🗳️ ${truncate(e.title, 240)}`);
  const lines: string[] = [];
  if (e.description) lines.push(e.description, '');
  lines.push(`**Status:** ${STATUS_LABEL[e.status]}`);
  if (e.status === 'NOMINATION') lines.push(`📝 Kandidatur bis ${ts(e.nominationEndsAt)} (${ts(e.nominationEndsAt, 'f')})`, `🗳️ Abstimmung danach bis ${ts(e.votingEndsAt, 'f')}`);
  if (e.status === 'VOTING') lines.push(`⏳ Abstimmung endet ${ts(e.votingEndsAt)} (${ts(e.votingEndsAt, 'f')})`);
  lines.push(`🪑 **${e.seats}** ${e.seats === 1 ? 'Platz' : 'Plätze'}${e.roleId ? ` für <@&${e.roleId}>` : ''} · ✋ ${e.votesPerVoter} ${e.votesPerVoter === 1 ? 'Stimme' : 'Stimmen'} pro Person · 🔒 geheim`);
  if (e.termDays) lines.push(`📅 Amtszeit: ${e.termDays} Tage`);
  if (cfg.showTurnout && (e.status === 'VOTING' || e.status === 'ENDED')) lines.push(`👥 Abgegebene Stimmzettel: **${turnout}**`);

  const req: string[] = [];
  if (e.voterRoleIds.length) req.push(`• Wählen: ${e.voterRoleIds.map((r) => `<@&${r}>`).join(' oder ')}`);
  if (e.candidateRoleIds.length) req.push(`• Kandidieren: ${e.candidateRoleIds.map((r) => `<@&${r}>`).join(' oder ')}`);
  if (e.minMemberDays) req.push(`• Mindestens ${e.minMemberDays} Tage auf dem Server`);
  if (req.length && !done) lines.push('', '**Bedingungen**', ...req);

  if (e.status === 'ENDED') {
    const results = (e.results as unknown as CandidateResult[]) ?? [];
    lines.push('', '**Ergebnis**');
    if (!results.length) lines.push('Keine Kandidaten.');
    results.slice(0, 20).forEach((r, i) => {
      const medal = r.elected ? (['🥇', '🥈', '🥉'][i] ?? '✅') : '▫️';
      lines.push(`${medal} <@${r.userId}> — **${r.votes}** ${r.votes === 1 ? 'Stimme' : 'Stimmen'} \`${bar(r.votes, Math.max(turnout, 1))}\``);
    });
  } else if (e.status !== 'CANCELLED') {
    lines.push('', `**Kandidaten (${e.candidates.length})**`);
    if (!e.candidates.length) lines.push(e.status === 'NOMINATION' ? '_Noch niemand – klicke auf „Kandidieren“!_' : '_Keine Kandidaten_');
    for (const c of e.candidates.slice(0, 25)) lines.push(`• <@${c.userId}>${c.statement ? ` – ${truncate(c.statement.replace(/\s+/g, ' '), 120)}` : ''}`);
  }
  em.setDescription(truncate(lines.join('\n'), 4000));
  em.setFooter({ text: `Wahl #${e.id} • Stimmen werden anonym gespeichert` });

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (e.status === 'NOMINATION') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`election:nominate:${e.id}`).setLabel('Kandidieren').setEmoji('🙋').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`election:withdraw:${e.id}`).setLabel('Zurückziehen').setStyle(ButtonStyle.Secondary),
    );
  } else if (e.status === 'VOTING') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`election:vote:${e.id}`).setLabel('Abstimmen').setEmoji('🗳️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`election:info:${e.id}`).setLabel('Kandidaten').setEmoji('📋').setStyle(ButtonStyle.Secondary),
    );
  }
  return { embeds: [em], components: row.components.length ? [row] : [] };
}

async function loadElection(id: number): Promise<ElectionFull | null> {
  return prisma.election.findUnique({ where: { id }, include: { candidates: { orderBy: { createdAt: 'asc' } } } });
}

async function channel(ctx: BotContext, guildId: string, channelId: string): Promise<GuildTextBasedChannel> {
  const ch = await getSendableChannel(getGuild(ctx, guildId), channelId);
  if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann in diesem Kanal nicht schreiben (Nachrichten senden + Links einbetten).');
  return ch;
}

async function refreshElection(ctx: BotContext, id: number) {
  const e = await loadElection(id);
  if (!e?.messageId || !ctx.client.guilds.cache.has(e.guildId)) return;
  const { config } = await ctx.config.get(e.guildId, 'elections');
  const turnout = e.status === 'ENDED' ? e.turnout : await prisma.electionVote.count({ where: { electionId: id } });
  const ch = await channel(ctx, e.guildId, e.channelId).catch(() => null);
  const msg = ch ? await ch.messages.fetch(e.messageId).catch(() => null) : null;
  await msg?.edit(buildElectionMessage(e, turnout, config)).catch((err) => log.debug({ err: err?.message }, 'Wahlnachricht nicht aktualisiert'));
}

function emitElection(ctx: BotContext, e: Election, extra: Record<string, unknown> = {}) {
  ctx.live(e.guildId, 'election.updated', { id: e.id, status: e.status, title: e.title, ...extra });
}

export async function publishElection(ctx: BotContext, id: number) {
  const e = await loadElection(id);
  if (!e) throw new RpcError('NOT_FOUND', 'Wahl nicht gefunden.');
  if (e.messageId) return e;
  const { config } = await ctx.config.get(e.guildId, 'elections');
  const ch = await channel(ctx, e.guildId, e.channelId);
  const ping = itemPing(e.ping, defaultPing(config));
  const msg = await ch.send({ content: withPing(ping, hasPing(ping) ? 'Eine neue Wahl hat begonnen!' : ''), ...buildElectionMessage(e, 0, config), allowedMentions: pingAllowed(ping) });
  const updated = await prisma.election.update({ where: { id }, data: { messageId: msg.id } });
  emitElection(ctx, updated);
  return updated;
}

/** Kandidatur beendet → Abstimmung starten. */
export async function startVoting(ctx: BotContext, id: number) {
  const e = await loadElection(id);
  if (!e || e.status !== 'NOMINATION') throw new RpcError('VALIDATION', 'Die Wahl ist nicht in der Kandidaturphase.');
  if (!e.candidates.length) {
    const cancelled = await prisma.election.update({ where: { id }, data: { status: 'CANCELLED', endedAt: new Date() } });
    await refreshElection(ctx, id);
    const ch = await channel(ctx, e.guildId, e.channelId).catch(() => null);
    await ch?.send({ content: `🚫 Die Wahl **${e.title}** wurde abgebrochen – es hat niemand kandidiert.`, reply: e.messageId ? { messageReference: e.messageId, failIfNotExists: false } : undefined }).catch(() => undefined);
    emitElection(ctx, cancelled);
    return cancelled;
  }
  const now = new Date();
  // Wurde die Kandidatur vorzeitig beendet, bleibt die geplante Abstimmungsdauer erhalten
  const votingEndsAt = e.nominationEndsAt > now ? new Date(now.getTime() + (e.votingEndsAt.getTime() - e.nominationEndsAt.getTime())) : e.votingEndsAt;
  const updated = await prisma.election.update({ where: { id }, data: { status: 'VOTING', nominationEndsAt: e.nominationEndsAt > now ? now : e.nominationEndsAt, votingEndsAt } });
  await refreshElection(ctx, id);
  const { config } = await ctx.config.get(e.guildId, 'elections');
  const ch = await channel(ctx, e.guildId, e.channelId).catch(() => null);
  await ch
    ?.send({
      content: withPing(itemPing(e.ping, defaultPing(config)), `🗳️ Die Abstimmung für **${e.title}** hat begonnen! ${e.candidates.length} Kandidaten · endet ${ts(votingEndsAt)}`),
      reply: e.messageId ? { messageReference: e.messageId, failIfNotExists: false } : undefined,
      allowedMentions: pingAllowed(itemPing(e.ping, defaultPing(config))),
    })
    .catch(() => undefined);
  emitElection(ctx, updated);
  return updated;
}

/** Holt alle Mitglieder mit einer Rolle (bei großen Servern einmalig nachladen). */
async function membersWithRole(guild: Guild, roleId: string): Promise<GuildMember[]> {
  if (guild.members.cache.size < guild.memberCount) await guild.members.fetch().catch(() => undefined);
  return [...(guild.roles.cache.get(roleId)?.members.values() ?? [])];
}

/** Auszählung, Rollenvergabe und Verkündung. */
export async function endElection(ctx: BotContext, id: number, actorId?: string) {
  const e = await loadElection(id);
  if (!e) throw new RpcError('NOT_FOUND', 'Wahl nicht gefunden.');
  if (e.status === 'ENDED' || e.status === 'CANCELLED') throw new RpcError('VALIDATION', 'Die Wahl ist bereits beendet.');
  if (e.status === 'NOMINATION') {
    await startVoting(ctx, id);
    throw new RpcError('VALIDATION', 'Die Kandidatur wurde beendet und die Abstimmung gestartet. Beende die Wahl, wenn abgestimmt wurde.');
  }
  const guild = getGuild(ctx, e.guildId);
  const { config } = await ctx.config.get(e.guildId, 'elections');
  const votes = await prisma.electionVote.findMany({ where: { electionId: id }, select: { candidateIds: true } });
  const results = tallyElection(e.candidates, votes, e.seats);
  const winners = results.filter((r) => r.elected).map((r) => r.userId);
  const now = new Date();

  // Rollen vergeben
  const roleNotes: string[] = [];
  if (e.roleId) {
    if (!botCanManageRole(guild, e.roleId)) roleNotes.push('⚠️ Die Rolle konnte nicht vergeben werden – die Bot-Rolle muss über der Wahl-Rolle stehen.');
    else {
      if (e.replaceRole) {
        for (const m of await membersWithRole(guild, e.roleId)) {
          if (!winners.includes(m.id)) await m.roles.remove(e.roleId, `Wahl #${e.id}: nicht wiedergewählt`).catch(() => undefined);
        }
      }
      for (const w of winners) {
        const m = await guild.members.fetch(w).catch(() => null);
        await m?.roles.add(e.roleId, `Wahl #${e.id}: gewählt`).catch(() => roleNotes.push(`⚠️ Rolle für <@${w}> nicht vergeben.`));
      }
    }
  }

  const updated = await prisma.election.update({
    where: { id },
    data: {
      status: 'ENDED',
      winners,
      results: results as unknown as Prisma.InputJsonValue,
      turnout: votes.length,
      endedAt: now,
      votingEndsAt: e.votingEndsAt > now ? now : e.votingEndsAt,
      termEndsAt: e.termDays ? new Date(now.getTime() + e.termDays * 86_400_000) : null,
    },
  });
  await refreshElection(ctx, id);

  const summary = winners.length ? `🎉 Gewählt ${winners.length === 1 ? 'wurde' : 'wurden'}: ${winners.map((w) => `<@${w}>`).join(', ')}` : '😕 Niemand hat eine Stimme erhalten – kein Ergebnis.';
  const text = `🏁 **${e.title}** ist beendet. ${summary}\n-# ${votes.length} Stimmzettel abgegeben${roleNotes.length ? `\n${roleNotes.join('\n')}` : ''}`;
  const ch = await channel(ctx, e.guildId, e.channelId).catch(() => null);
  await ch?.send({ content: text, reply: e.messageId ? { messageReference: e.messageId, failIfNotExists: false } : undefined, allowedMentions: { users: winners } }).catch(() => undefined);
  if (config.archiveChannelId && config.archiveChannelId !== e.channelId) {
    const arch = await getSendableChannel(guild, config.archiveChannelId);
    await arch?.send({ ...buildElectionMessage({ ...updated, candidates: e.candidates }, votes.length, config), allowedMentions: { parse: [] } }).catch(() => undefined);
  }
  if (config.dmWinners) {
    for (const w of winners) {
      const user = await ctx.client.users.fetch(w).catch(() => null);
      await user?.send({ embeds: [embed(COLORS.success).setTitle('🎉 Du wurdest gewählt!').setDescription(`Du hast die Wahl **${e.title}** auf **${guild.name}** gewonnen.${e.termDays ? ` Deine Amtszeit beträgt ${e.termDays} Tage.` : ''}`)] }).catch(() => undefined);
    }
  }
  await ctx.logs.write({ guildId: e.guildId, category: 'server', type: 'election', summary: `Wahl „${e.title}“ beendet – ${winners.length} gewählt, ${votes.length} Stimmzettel`, actorId: actorId ?? null, data: { electionId: e.id, winners, turnout: votes.length } });
  const winnerNames = (await Promise.all(winners.map((w) => guild.members.fetch(w).then((m) => m.displayName).catch(() => null)))).filter(Boolean);
  emitElection(ctx, updated, { ended: true, winnerNames });
  return updated;
}

/** Legt eine Wahl an (aus dem Dashboard oder als automatische Wiederholung). */
export async function createElectionFrom(base: Omit<Prisma.ElectionUncheckedCreateInput, 'nominationEndsAt' | 'votingEndsAt'>, nominationHours: number, votingHours: number, candidates: string[] = []) {
  const now = Date.now();
  const nominationEndsAt = new Date(now + nominationHours * 3_600_000);
  const votingEndsAt = new Date(nominationEndsAt.getTime() + votingHours * 3_600_000);
  return prisma.election.create({
    data: {
      ...base,
      status: nominationHours > 0 ? 'NOMINATION' : 'VOTING',
      nominationEndsAt,
      votingEndsAt,
      candidates: candidates.length ? { create: candidates.map((userId, i) => ({ userId, createdAt: new Date(now + i) })) } : undefined,
    },
  });
}

// ─────────────────────────── Beschlüsse ───────────────────────────

async function resolutionCounts(id: number) {
  const rows = await prisma.resolutionVote.groupBy({ by: ['choice'], where: { resolutionId: id }, _count: true });
  const get = (c: string) => rows.find((r) => r.choice === c)?._count ?? 0;
  return { yes: get('YES'), no: get('NO'), abstain: get('ABSTAIN') };
}

function buildResolutionMessage(r: Resolution, total: number, cfg: Cfg) {
  const open = r.status === 'OPEN';
  const em = embed(r.status === 'ENDED' ? (r.passed ? COLORS.success : COLORS.danger) : open ? hexToInt(cfg.color) : COLORS.muted).setTitle(`📜 Beschluss: ${truncate(r.title, 230)}`);
  const lines: string[] = [];
  if (r.description) lines.push(r.description, '');
  lines.push(`⚖️ ${r.majority === 'two_thirds' ? 'Zwei-Drittel-Mehrheit' : 'Einfache Mehrheit'}${r.quorum ? ` · Quorum: ${r.quorum} Stimmen` : ''} · 🔒 geheim`);
  if (r.voterRoleIds.length) lines.push(`🗳️ Stimmberechtigt: ${r.voterRoleIds.map((x) => `<@&${x}>`).join(' oder ')}`);
  if (open) {
    lines.push(`⏳ Endet ${ts(r.endsAt)} (${ts(r.endsAt, 'f')})`);
    if (cfg.showTurnout) lines.push(`👥 Bisher abgestimmt: **${total}**`);
  }
  if (r.status === 'ENDED') {
    const sum = r.yes + r.no + r.abstain;
    const outcome = resolutionOutcome(r);
    lines.push(
      '',
      `## ${r.passed ? '✅ Angenommen' : '❌ Abgelehnt'}`,
      `👍 Ja: **${r.yes}** \`${bar(r.yes, sum)}\``,
      `👎 Nein: **${r.no}** \`${bar(r.no, sum)}\``,
      `🤷 Enthaltung: **${r.abstain}** \`${bar(r.abstain, sum)}\``,
      `-# ${outcome.reason}`,
    );
  }
  if (r.status === 'CANCELLED') lines.push('', '🚫 Dieser Beschluss wurde zurückgezogen.');
  em.setDescription(truncate(lines.join('\n'), 4000)).setFooter({ text: `Beschluss #${r.id} • Du kannst deine Stimme bis zum Ende ändern` });
  const components = open
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(`resolution:vote:${r.id}:YES`).setLabel('Ja').setEmoji('👍').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`resolution:vote:${r.id}:NO`).setLabel('Nein').setEmoji('👎').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`resolution:vote:${r.id}:ABSTAIN`).setLabel('Enthaltung').setEmoji('🤷').setStyle(ButtonStyle.Secondary),
        ),
      ]
    : [];
  return { embeds: [em], components };
}

async function refreshResolution(ctx: BotContext, id: number) {
  const r = await prisma.resolution.findUnique({ where: { id } });
  if (!r?.messageId || !ctx.client.guilds.cache.has(r.guildId)) return;
  const { config } = await ctx.config.get(r.guildId, 'elections');
  const total = await prisma.resolutionVote.count({ where: { resolutionId: id } });
  const ch = await channel(ctx, r.guildId, r.channelId).catch(() => null);
  const msg = ch ? await ch.messages.fetch(r.messageId).catch(() => null) : null;
  await msg?.edit(buildResolutionMessage(r, total, config)).catch(() => undefined);
}

export async function publishResolution(ctx: BotContext, id: number) {
  const r = await prisma.resolution.findUnique({ where: { id } });
  if (!r) throw new RpcError('NOT_FOUND', 'Beschluss nicht gefunden.');
  if (r.messageId) return r;
  const { config } = await ctx.config.get(r.guildId, 'elections');
  const ch = await channel(ctx, r.guildId, r.channelId);
  const ping = itemPing(r.ping, defaultPing(config));
  const msg = await ch.send({ content: withPing(ping, hasPing(ping) ? 'Neuer Beschluss zur Abstimmung!' : ''), ...buildResolutionMessage(r, 0, config), allowedMentions: pingAllowed(ping) });
  const updated = await prisma.resolution.update({ where: { id }, data: { messageId: msg.id } });
  ctx.live(r.guildId, 'resolution.updated', { id, status: updated.status });
  return updated;
}

export async function endResolution(ctx: BotContext, id: number, actorId?: string) {
  const r = await prisma.resolution.findUnique({ where: { id } });
  if (!r) throw new RpcError('NOT_FOUND', 'Beschluss nicht gefunden.');
  if (r.status !== 'OPEN') throw new RpcError('VALIDATION', 'Der Beschluss ist bereits beendet.');
  const counts = await resolutionCounts(id);
  const outcome = resolutionOutcome({ ...counts, quorum: r.quorum, majority: r.majority });
  const now = new Date();
  const updated = await prisma.resolution.update({ where: { id }, data: { ...counts, passed: outcome.passed, status: 'ENDED', endedAt: now, endsAt: r.endsAt > now ? now : r.endsAt } });
  await refreshResolution(ctx, id);
  const ch = await channel(ctx, r.guildId, r.channelId).catch(() => null);
  await ch
    ?.send({
      content: `📜 Beschluss **${r.title}**: ${outcome.passed ? '✅ **angenommen**' : '❌ **abgelehnt**'} (👍 ${counts.yes} · 👎 ${counts.no} · 🤷 ${counts.abstain})\n-# ${outcome.reason}`,
      reply: r.messageId ? { messageReference: r.messageId, failIfNotExists: false } : undefined,
    })
    .catch(() => undefined);
  await ctx.logs.write({ guildId: r.guildId, category: 'server', type: 'resolution', summary: `Beschluss „${r.title}“ ${outcome.passed ? 'angenommen' : 'abgelehnt'} (${counts.yes}/${counts.no}/${counts.abstain})`, actorId: actorId ?? null, data: { resolutionId: id, ...counts } });
  ctx.live(r.guildId, 'resolution.updated', { id, status: 'ENDED', passed: outcome.passed, title: r.title });
  return updated;
}

// ─────────────────────────── Interaktionen ───────────────────────────

async function handleElection(i: ComponentInteraction, args: string[], ctx: BotContext) {
  const [action, rawId] = args;
  const id = Number(rawId);
  const e = Number.isInteger(id) ? await loadElection(id) : null;
  if (!e || e.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Wahl nicht gefunden.');
  const scope = `election:${e.id}`;

  if (action === 'info' && i.isButton()) {
    const lines = e.candidates.map((c) => `**<@${c.userId}>**\n${c.statement ? truncate(c.statement, 400) : '_Keine Vorstellung_'}`);
    await i.reply({ embeds: [embed(COLORS.info).setTitle(`📋 Kandidaten – ${truncate(e.title, 200)}`).setDescription(truncate(lines.join('\n\n') || 'Keine Kandidaten.', 4000))], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }

  if (action === 'nominate' && i.isButton()) {
    if (e.status !== 'NOMINATION') throw new RpcError('VALIDATION', 'Die Kandidaturphase ist vorbei.');
    const reason = memberEligible(i.member, e.candidateRoleIds, e.minMemberDays);
    if (reason) throw new RpcError('FORBIDDEN', reason);
    const existing = e.candidates.find((c) => c.userId === i.user.id);
    const input = new TextInputBuilder().setCustomId('statement').setLabel('Warum sollte man dich wählen?').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(800).setPlaceholder('Stell dich kurz vor (optional)');
    if (existing?.statement) input.setValue(existing.statement);
    const modal = new ModalBuilder().setCustomId(`election:statement:${e.id}`).setTitle(existing ? 'Kandidatur bearbeiten' : 'Kandidieren').addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
    await i.showModal(modal);
    return;
  }

  if (action === 'statement' && i.isModalSubmit()) {
    if (e.status !== 'NOMINATION') throw new RpcError('VALIDATION', 'Die Kandidaturphase ist vorbei.');
    const reason = memberEligible(i.member, e.candidateRoleIds, e.minMemberDays);
    if (reason) throw new RpcError('FORBIDDEN', reason);
    if (e.candidates.length >= 25 && !e.candidates.some((c) => c.userId === i.user.id)) throw new RpcError('LIMIT', 'Es gibt bereits 25 Kandidaten (Maximum).');
    const statement = i.fields.getTextInputValue('statement').trim() || null;
    await prisma.electionCandidate.upsert({ where: { electionId_userId: { electionId: e.id, userId: i.user.id } }, create: { electionId: e.id, userId: i.user.id, statement }, update: { statement } });
    await i.reply({ embeds: [success(`Du kandidierst für **${e.title}**. Viel Erfolg! 🍀`)], flags: MessageFlags.Ephemeral });
    await refreshElection(ctx, e.id);
    emitElection(ctx, e, { candidate: i.user.id });
    return;
  }

  if (action === 'withdraw' && i.isButton()) {
    if (e.status !== 'NOMINATION') throw new RpcError('VALIDATION', 'Zurückziehen ist nur während der Kandidatur möglich.');
    const res = await prisma.electionCandidate.deleteMany({ where: { electionId: e.id, userId: i.user.id } });
    await i.reply({ embeds: [res.count ? success('Deine Kandidatur wurde zurückgezogen.') : failure('Du kandidierst nicht.')], flags: MessageFlags.Ephemeral });
    if (res.count) {
      await refreshElection(ctx, e.id);
      emitElection(ctx, e);
    }
    return;
  }

  if (action === 'vote' && i.isButton()) {
    if (e.status !== 'VOTING') throw new RpcError('VALIDATION', 'Die Abstimmung läuft gerade nicht.');
    const reason = memberEligible(i.member, e.voterRoleIds, e.minMemberDays);
    if (reason) throw new RpcError('FORBIDDEN', reason);
    if (!e.candidates.length) throw new RpcError('VALIDATION', 'Es gibt keine Kandidaten.');
    const existing = await prisma.electionVote.findUnique({ where: { electionId_voterHash: { electionId: e.id, voterHash: hashFor(scope, i.user.id) } } });
    const members = await i.guild.members.fetch({ user: e.candidates.map((c) => c.userId) }).catch(() => null);
    const max = Math.min(e.votesPerVoter, e.candidates.length);
    const select = new StringSelectMenuBuilder()
      .setCustomId(`election:ballot:${e.id}`)
      .setPlaceholder(max === 1 ? 'Wähle eine Person' : `Wähle bis zu ${max} Personen`)
      .setMinValues(1)
      .setMaxValues(max)
      .addOptions(
        e.candidates.map((c) => ({
          label: truncate(members?.get(c.userId)?.displayName ?? c.userId, 100),
          value: c.userId,
          description: c.statement ? truncate(c.statement.replace(/\s+/g, ' '), 100) : undefined,
          default: existing?.candidateIds.includes(c.userId) ?? false,
        })),
      );
    await i.reply({
      embeds: [embed(COLORS.info).setTitle(`🗳️ ${truncate(e.title, 200)}`).setDescription(`${existing ? '✏️ Du hast bereits abgestimmt – du kannst deine Wahl bis zum Ende ändern.' : `Du hast **${max}** ${max === 1 ? 'Stimme' : 'Stimmen'}.`}\n🔒 Deine Stimme ist geheim: Niemand – auch kein Admin – kann sehen, wen du gewählt hast.`)],
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === 'ballot' && i.isStringSelectMenu()) {
    if (e.status !== 'VOTING') throw new RpcError('VALIDATION', 'Die Abstimmung ist bereits beendet.');
    const reason = memberEligible(i.member, e.voterRoleIds, e.minMemberDays);
    if (reason) throw new RpcError('FORBIDDEN', reason);
    const valid = new Set(e.candidates.map((c) => c.userId));
    const picks = [...new Set(i.values)].filter((v) => valid.has(v)).slice(0, e.votesPerVoter);
    if (!picks.length) throw new RpcError('VALIDATION', 'Ungültige Auswahl.');
    const voter = hashFor(scope, i.user.id);
    await prisma.electionVote.upsert({ where: { electionId_voterHash: { electionId: e.id, voterHash: voter } }, create: { electionId: e.id, voterHash: voter, candidateIds: picks }, update: { candidateIds: picks, createdAt: new Date() } });
    dirtyElections.add(e.id);
    ctx.live(e.guildId, 'election.vote', { id: e.id });
    await i.update({ embeds: [success(`Deine Stimme wurde gespeichert (${picks.map((p) => `<@${p}>`).join(', ')}). Du kannst sie bis zum Ende ändern.\n🔒 Gespeichert wird nur ein anonymer Schlüssel – nicht dein Name.`)], components: [] });
  }
}

async function handleResolution(i: ComponentInteraction, args: string[], ctx: BotContext) {
  const [action, rawId, choice] = args;
  if (action !== 'vote' || !i.isButton() || !['YES', 'NO', 'ABSTAIN'].includes(choice ?? '')) return;
  const id = Number(rawId);
  const r = Number.isInteger(id) ? await prisma.resolution.findUnique({ where: { id } }) : null;
  if (!r || r.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Beschluss nicht gefunden.');
  if (r.status !== 'OPEN') throw new RpcError('VALIDATION', 'Die Abstimmung ist beendet.');
  const reason = memberEligible(i.member, r.voterRoleIds, 0);
  if (reason) throw new RpcError('FORBIDDEN', reason);
  const voter = hashFor(`resolution:${r.id}`, i.user.id);
  const before = await prisma.resolutionVote.findUnique({ where: { resolutionId_voterHash: { resolutionId: r.id, voterHash: voter } } });
  await prisma.resolutionVote.upsert({ where: { resolutionId_voterHash: { resolutionId: r.id, voterHash: voter } }, create: { resolutionId: r.id, voterHash: voter, choice: choice! }, update: { choice: choice! } });
  dirtyResolutions.add(r.id);
  ctx.live(r.guildId, 'resolution.vote', { id: r.id });
  const label = { YES: '👍 Ja', NO: '👎 Nein', ABSTAIN: '🤷 Enthaltung' }[choice as 'YES'];
  await i.reply({ embeds: [success(`${before ? 'Stimme geändert' : 'Stimme gespeichert'}: **${label}**\n🔒 Geheim – niemand kann sehen, wie du abgestimmt hast.`)], flags: MessageFlags.Ephemeral });
}

// ─────────────────────────── Zeitsteuerung ───────────────────────────

async function tick(ctx: BotContext) {
  const now = new Date();
  const active = (guildId: string) => ctx.client.guilds.cache.has(guildId) && ctx.config.isEnabled(guildId, 'elections');

  for (const e of await prisma.election.findMany({ where: { status: 'NOMINATION', nominationEndsAt: { lte: now } }, take: 10 })) {
    if (await active(e.guildId)) await startVoting(ctx, e.id).catch((err) => log.warn({ err: err?.message, id: e.id }, 'Abstimmung nicht gestartet'));
  }
  for (const e of await prisma.election.findMany({ where: { status: 'VOTING', votingEndsAt: { lte: now } }, take: 10 })) {
    if (await active(e.guildId)) await endElection(ctx, e.id).catch((err) => log.warn({ err: err?.message, id: e.id }, 'Wahl nicht ausgezählt'));
  }
  // Amtszeit abgelaufen → Rolle entziehen (außer bei Wiederwahl in einer neueren Wahl)
  for (const e of await prisma.election.findMany({ where: { status: 'ENDED', termProcessed: false, termEndsAt: { lte: now } }, take: 10 })) {
    if (!(await active(e.guildId))) continue;
    await prisma.election.update({ where: { id: e.id }, data: { termProcessed: true } });
    if (!e.roleId) continue;
    const guild = getGuild(ctx, e.guildId);
    if (!botCanManageRole(guild, e.roleId)) continue;
    const newer = await prisma.election.findMany({ where: { guildId: e.guildId, roleId: e.roleId, status: 'ENDED', endedAt: { gt: e.endedAt ?? e.createdAt } }, select: { winners: true } });
    const keep = new Set(newer.flatMap((n) => n.winners));
    for (const w of e.winners) {
      if (keep.has(w)) continue;
      const m = await guild.members.fetch(w).catch(() => null);
      await m?.roles.remove(e.roleId, `Wahl #${e.id}: Amtszeit beendet`).catch(() => undefined);
    }
    const ch = await getSendableChannel(guild, e.channelId);
    await ch?.send({ content: `📅 Die Amtszeit aus **${e.title}** ist beendet.`, allowedMentions: { parse: [] } }).catch(() => undefined);
  }
  // Wiederkehrende Wahlen: neue Runde anlegen (Kette läuft über die jeweils neueste Wahl weiter)
  for (const e of await prisma.election.findMany({ where: { status: { in: ['ENDED', 'CANCELLED'] }, repeatDays: { not: null } }, include: { candidates: false }, take: 20 })) {
    if (now.getTime() < e.createdAt.getTime() + e.repeatDays! * 86_400_000) continue;
    if (!(await active(e.guildId))) continue;
    await prisma.election.update({ where: { id: e.id }, data: { repeatDays: null } });
    const nominationHours = (e.nominationEndsAt.getTime() - e.createdAt.getTime()) / 3_600_000;
    const votingHours = (e.votingEndsAt.getTime() - e.nominationEndsAt.getTime()) / 3_600_000;
    const next = await createElectionFrom(
      {
        guildId: e.guildId,
        title: e.title,
        description: e.description,
        channelId: e.channelId,
        roleId: e.roleId,
        seats: e.seats,
        votesPerVoter: e.votesPerVoter,
        voterRoleIds: e.voterRoleIds,
        candidateRoleIds: e.candidateRoleIds,
        minMemberDays: e.minMemberDays,
        replaceRole: e.replaceRole,
        termDays: e.termDays,
        repeatDays: e.repeatDays,
        createdBy: e.createdBy,
        ping: (e.ping ?? {}) as Prisma.InputJsonValue,
      },
      Math.max(0, nominationHours),
      Math.max(1, votingHours),
    );
    await publishElection(ctx, next.id).catch(async (err) => {
      log.warn({ err: err?.message, id: next.id }, 'Wiederkehrende Wahl konnte nicht veröffentlicht werden');
      await prisma.election.update({ where: { id: next.id }, data: { status: 'CANCELLED', endedAt: new Date() } });
    });
  }

  for (const r of await prisma.resolution.findMany({ where: { status: 'OPEN', endsAt: { lte: now } }, take: 10 })) {
    if (await active(r.guildId)) await endResolution(ctx, r.id).catch((err) => log.warn({ err: err?.message, id: r.id }, 'Beschluss nicht ausgezählt'));
  }

  // Stimmenzähler gebündelt aktualisieren (Ratenlimits)
  for (const id of [...dirtyElections]) {
    dirtyElections.delete(id);
    await refreshElection(ctx, id);
  }
  for (const id of [...dirtyResolutions]) {
    dirtyResolutions.delete(id);
    await refreshResolution(ctx, id);
  }
}

// ─────────────────────────── RPC ───────────────────────────

const idInput = z.object({ guildId: snowflake, id: z.number().int(), actorId: snowflake.optional() });

async function own<T extends { guildId: string }>(row: T | null, guildId: string, what: string): Promise<T> {
  if (!row || row.guildId !== guildId) throw new RpcError('NOT_FOUND', `${what} nicht gefunden.`);
  return row;
}

export const electionsModule: BotModule = {
  id: 'elections',
  components: [
    { prefix: 'election', handle: handleElection },
    { prefix: 'resolution', handle: handleResolution },
  ],
  jobs: [{ name: 'elections-tick', intervalMs: 20_000, initialDelayMs: 10_000, run: tick }],
  rpc: {
    async 'election.publish'(p, ctx) {
      const input = parse(idInput, p);
      await own(await prisma.election.findUnique({ where: { id: input.id } }), input.guildId, 'Wahl');
      return publishElection(ctx, input.id);
    },
    async 'election.startVoting'(p, ctx) {
      const input = parse(idInput, p);
      await own(await prisma.election.findUnique({ where: { id: input.id } }), input.guildId, 'Wahl');
      return startVoting(ctx, input.id);
    },
    async 'election.end'(p, ctx) {
      const input = parse(idInput, p);
      await own(await prisma.election.findUnique({ where: { id: input.id } }), input.guildId, 'Wahl');
      return endElection(ctx, input.id, input.actorId);
    },
    async 'election.cancel'(p, ctx) {
      const input = parse(idInput, p);
      const e = await own(await prisma.election.findUnique({ where: { id: input.id } }), input.guildId, 'Wahl');
      if (e.status === 'ENDED' || e.status === 'CANCELLED') throw new RpcError('VALIDATION', 'Die Wahl ist bereits beendet.');
      const updated = await prisma.election.update({ where: { id: e.id }, data: { status: 'CANCELLED', endedAt: new Date(), repeatDays: null } });
      await refreshElection(ctx, e.id);
      emitElection(ctx, updated);
      return updated;
    },
    async 'election.refresh'(p, ctx) {
      const input = parse(idInput, p);
      await own(await prisma.election.findUnique({ where: { id: input.id } }), input.guildId, 'Wahl');
      await refreshElection(ctx, input.id);
      return { ok: true };
    },
    async 'resolution.publish'(p, ctx) {
      const input = parse(idInput, p);
      await own(await prisma.resolution.findUnique({ where: { id: input.id } }), input.guildId, 'Beschluss');
      return publishResolution(ctx, input.id);
    },
    async 'resolution.end'(p, ctx) {
      const input = parse(idInput, p);
      await own(await prisma.resolution.findUnique({ where: { id: input.id } }), input.guildId, 'Beschluss');
      return endResolution(ctx, input.id, input.actorId);
    },
    async 'resolution.cancel'(p, ctx) {
      const input = parse(idInput, p);
      const r = await own(await prisma.resolution.findUnique({ where: { id: input.id } }), input.guildId, 'Beschluss');
      if (r.status !== 'OPEN') throw new RpcError('VALIDATION', 'Der Beschluss ist bereits beendet.');
      const updated = await prisma.resolution.update({ where: { id: r.id }, data: { status: 'CANCELLED', endedAt: new Date() } });
      await refreshResolution(ctx, r.id);
      ctx.live(r.guildId, 'resolution.updated', { id: r.id, status: 'CANCELLED' });
      return updated;
    },
  },
};
