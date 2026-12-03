import { prisma } from './prisma';
import { percentChange } from './community';

/**
 * Server-Rückblick („Wrapped“) für einen Monat oder ein Jahr.
 * Zeiträume in UTC-Kalendergrenzen; Uhrzeiten und Wochentage in Europe/Berlin.
 */

export type RecapPeriod = { kind: 'month'; year: number; month: number } | { kind: 'year'; year: number };

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const TZ = 'Europe/Berlin';

export function periodRange(p: RecapPeriod) {
  if (p.kind === 'year') {
    return { start: new Date(Date.UTC(p.year, 0, 1)), end: new Date(Date.UTC(p.year + 1, 0, 1)), prevStart: new Date(Date.UTC(p.year - 1, 0, 1)), label: String(p.year) };
  }
  return {
    start: new Date(Date.UTC(p.year, p.month - 1, 1)),
    end: new Date(Date.UTC(p.year, p.month, 1)),
    prevStart: new Date(Date.UTC(p.year, p.month - 2, 1)),
    label: `${MONTHS[p.month - 1]} ${p.year}`,
  };
}

/** Vorheriger abgeschlossener Monat bzw. Jahr. */
export function previousPeriod(kind: 'month' | 'year', now = new Date()): RecapPeriod {
  if (kind === 'year') return { kind: 'year', year: now.getUTCFullYear() - 1 };
  const m = now.getUTCMonth(); // 0-basiert = Vormonat 1-basiert
  return m === 0 ? { kind: 'month', year: now.getUTCFullYear() - 1, month: 12 } : { kind: 'month', year: now.getUTCFullYear(), month: m };
}

export function periodKey(p: RecapPeriod) {
  return p.kind === 'year' ? `year:${p.year}` : `month:${p.year}-${String(p.month).padStart(2, '0')}`;
}

/** Charakter des Servers nach der aktivsten Uhrzeit. */
export function personality(peakHour: number | null): { title: string; emoji: string; text: string } {
  if (peakHour === null) return { title: 'Ruhiger Server', emoji: '🍃', text: 'Hier war es eher entspannt.' };
  if (peakHour >= 22 || peakHour < 4) return { title: 'Nachteulen', emoji: '🦉', text: 'Ihr seid nachts am aktivsten – Schlaf wird überbewertet.' };
  if (peakHour < 10) return { title: 'Frühaufsteher', emoji: '🌅', text: 'Bei euch geht es schon morgens rund.' };
  if (peakHour < 14) return { title: 'Mittagspausen-Crew', emoji: '🥪', text: 'Mittags ist bei euch am meisten los.' };
  if (peakHour < 18) return { title: 'Nachmittags-Squad', emoji: '☀️', text: 'Nach der Schule und Arbeit trefft ihr euch hier.' };
  return { title: 'Feierabend-Gang', emoji: '🌆', text: 'Abends ist euer Server das Wohnzimmer.' };
}

export interface RecapPerson {
  userId: string;
  username: string;
  avatar: string | null;
  value: number;
}

export interface Recap {
  label: string;
  kind: 'month' | 'year';
  start: string;
  end: string;
  totals: { messages: number; voiceMinutes: number; joins: number; leaves: number; modActions: number; activeMembers: number };
  trend: { messages: number | null; activeMembers: number | null };
  members: { start: number | null; end: number | null };
  topChatters: RecapPerson[];
  topVoice: RecapPerson[];
  mostHelpful: RecapPerson[];
  topInviters: RecapPerson[];
  starAuthor: RecapPerson | null;
  busiestDay: { date: string; messages: number } | null;
  peakHour: number | null;
  hours: number[];
  weekdays: number[];
  favoriteWeekday: string | null;
  daily: { date: string; messages: number }[];
  extras: { giveaways: number; giveawayEntries: number; suggestions: number; suggestionsApproved: number; polls: number; elections: number; tickets: number; countingRecord: number };
  personality: { title: string; emoji: string; text: string };
  empty: boolean;
}

export async function computeRecap(guildId: string, p: RecapPeriod): Promise<Recap> {
  const r = periodRange(p);
  const { start, end, prevStart } = r;
  const sumHours = (from: Date, to: Date) => prisma.guildStatHour.aggregate({ where: { guildId, hour: { gte: from, lt: to } }, _sum: { messages: true, joins: true, leaves: true, modActions: true, voiceMinutes: true } });
  const dateRange = { gte: start, lt: end };

  const [cur, prev, active, prevActive, chatters, voice, helpful, inviters, stars, hourRows, dayRows, memberStart, memberEnd, giveaways, entries, suggestions, approved, polls, elections, tickets, counting] = await Promise.all([
    sumHours(start, end),
    sumHours(prevStart, start),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId, date: dateRange, messages: { gt: 0 } } }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId, date: { gte: prevStart, lt: start }, messages: { gt: 0 } } }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId, date: dateRange }, _sum: { messages: true }, orderBy: { _sum: { messages: 'desc' } }, take: 5 }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where: { guildId, date: dateRange, voiceMinutes: { gt: 0 } }, _sum: { voiceMinutes: true }, orderBy: { _sum: { voiceMinutes: 'desc' } }, take: 3 }),
    prisma.reputationLog.groupBy({ by: ['toId'], where: { guildId, createdAt: dateRange, source: { not: 'admin' } }, _count: true, orderBy: { _count: { toId: 'desc' } }, take: 3 }),
    prisma.inviteJoin.groupBy({ by: ['inviterId'], where: { guildId, joinedAt: dateRange, inviterId: { not: null }, fake: false }, _count: true, orderBy: { _count: { inviterId: 'desc' } }, take: 3 }),
    prisma.starboardEntry.groupBy({ by: ['authorId'], where: { guildId, createdAt: dateRange, starboardMessageId: { not: null } }, _sum: { stars: true }, orderBy: { _sum: { stars: 'desc' } }, take: 1 }),
    prisma.$queryRaw<{ h: number; n: number }[]>`SELECT EXTRACT(HOUR FROM ("hour" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ})::int AS h, SUM(messages)::int AS n FROM "GuildStatHour" WHERE "guildId" = ${guildId} AND "hour" >= ${start} AND "hour" < ${end} GROUP BY 1`,
    prisma.$queryRaw<{ d: Date; n: number }[]>`SELECT DATE(("hour" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}) AS d, SUM(messages)::int AS n FROM "GuildStatHour" WHERE "guildId" = ${guildId} AND "hour" >= ${start} AND "hour" < ${end} GROUP BY 1 ORDER BY 1`,
    prisma.guildStatDay.findFirst({ where: { guildId, date: { gte: start, lt: end } }, orderBy: { date: 'asc' }, select: { memberCount: true } }),
    prisma.guildStatDay.findFirst({ where: { guildId, date: { gte: start, lt: end } }, orderBy: { date: 'desc' }, select: { memberCount: true } }),
    prisma.giveaway.count({ where: { guildId, status: 'ENDED', endedAt: dateRange } }),
    prisma.giveawayEntry.count({ where: { giveaway: { guildId }, createdAt: dateRange } }),
    prisma.suggestion.count({ where: { guildId, createdAt: dateRange } }),
    prisma.suggestion.count({ where: { guildId, createdAt: dateRange, status: { in: ['APPROVED', 'IMPLEMENTED'] } } }),
    prisma.poll.count({ where: { guildId, createdAt: dateRange } }),
    prisma.election.count({ where: { guildId, status: 'ENDED', endedAt: dateRange } }),
    prisma.ticket.count({ where: { guildId, createdAt: dateRange } }),
    prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId, moduleKey: 'counting', key: 'state' } } }),
  ]);

  const ids = [...new Set([...chatters.map((c) => c.userId), ...voice.map((v) => v.userId), ...helpful.map((h) => h.toId), ...inviters.map((i) => i.inviterId!), ...stars.map((s) => s.authorId)])];
  const profiles = ids.length ? await prisma.memberProfile.findMany({ where: { guildId, userId: { in: ids } }, select: { userId: true, username: true, avatar: true } }) : [];
  const pm = new Map(profiles.map((x) => [x.userId, x]));
  const person = (userId: string, value: number): RecapPerson => ({ userId, username: pm.get(userId)?.username ?? userId, avatar: pm.get(userId)?.avatar ?? null, value });

  const hours = Array.from({ length: 24 }, (_, h) => hourRows.find((x) => x.h === h)?.n ?? 0);
  const peak = Math.max(...hours);
  const peakHour = peak > 0 ? hours.indexOf(peak) : null;
  const weekdays = Array.from({ length: 7 }, () => 0);
  const daily = dayRows.map((d) => {
    const date = d.d.toISOString().slice(0, 10);
    weekdays[new Date(`${date}T12:00:00Z`).getUTCDay()] += d.n;
    return { date, messages: d.n };
  });
  const busiest = daily.reduce<{ date: string; messages: number } | null>((best, d) => (!best || d.messages > best.messages ? d : best), null);
  const wdMax = Math.max(...weekdays);
  const c = cur._sum;
  const messages = c.messages ?? 0;

  return {
    label: r.label,
    kind: p.kind,
    start: start.toISOString(),
    end: end.toISOString(),
    totals: { messages, voiceMinutes: c.voiceMinutes ?? 0, joins: c.joins ?? 0, leaves: c.leaves ?? 0, modActions: c.modActions ?? 0, activeMembers: active.length },
    trend: { messages: percentChange(messages, prev._sum.messages ?? 0), activeMembers: percentChange(active.length, prevActive.length) },
    members: { start: memberStart?.memberCount ?? null, end: memberEnd?.memberCount ?? null },
    topChatters: chatters.map((x) => person(x.userId, x._sum.messages ?? 0)).filter((x) => x.value > 0),
    topVoice: voice.map((x) => person(x.userId, x._sum.voiceMinutes ?? 0)),
    mostHelpful: helpful.map((x) => person(x.toId, x._count)),
    topInviters: inviters.map((x) => person(x.inviterId!, x._count)),
    starAuthor: stars[0] ? person(stars[0].authorId, stars[0]._sum.stars ?? 0) : null,
    busiestDay: busiest && busiest.messages > 0 ? busiest : null,
    peakHour,
    hours,
    weekdays,
    favoriteWeekday: wdMax > 0 ? WEEKDAYS[weekdays.indexOf(wdMax)]! : null,
    daily,
    extras: { giveaways, giveawayEntries: entries, suggestions, suggestionsApproved: approved, polls, elections, tickets, countingRecord: Number((counting?.value as { highscore?: number } | null)?.highscore ?? 0) },
    personality: personality(peakHour),
    empty: messages === 0 && active.length === 0 && (c.voiceMinutes ?? 0) === 0,
  };
}
