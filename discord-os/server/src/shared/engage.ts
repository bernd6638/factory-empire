import { z } from 'zod';
import { snowflake } from './modules';
import { pingSchema } from './ping';

const pingSchemaOpt = pingSchema.optional();

/**
 * Reine Logik für Vorschläge, Umfragen, Reputation, Einladungen, Team-Manager, Backups und Feeds
 * (ohne Discord-Abhängigkeit, gut testbar).
 */

// ─────────────── Vorschläge ───────────────

export const SUGGESTION_STATUS = {
  PENDING: { label: 'Offen', emoji: '🗳️', color: 0x5865ff },
  CONSIDERED: { label: 'Wird geprüft', emoji: '🔎', color: 0xf59e0b },
  APPROVED: { label: 'Angenommen', emoji: '✅', color: 0x22c55e },
  IMPLEMENTED: { label: 'Umgesetzt', emoji: '🚀', color: 0x8b5cf6 },
  DENIED: { label: 'Abgelehnt', emoji: '❌', color: 0xef4444 },
} as const;
export type SuggestionStatusKey = keyof typeof SUGGESTION_STATUS;

export const suggestionDecisionSchema = z.object({
  status: z.enum(['PENDING', 'CONSIDERED', 'APPROVED', 'IMPLEMENTED', 'DENIED']),
  response: z.string().max(1000).optional().default(''),
});

/** Zustimmung in Prozent (null ohne Stimmen). */
export function approval(up: number, down: number): number | null {
  const t = up + down;
  return t ? Math.round((up / t) * 100) : null;
}

// ─────────────── Umfragen ───────────────

export const pollInputSchema = z
  .object({
    channelId: snowflake,
    question: z.string().min(1).max(300),
    options: z
      .array(z.object({ label: z.string().min(1).max(80), emoji: z.string().max(64).optional().default('') }))
      .min(2, 'Mindestens 2 Antworten')
      .max(10, 'Höchstens 10 Antworten'),
    maxChoices: z.number().int().min(1).max(10).default(1),
    anonymous: z.boolean().default(true),
    roleIds: z.array(snowflake).max(20).default(() => []),
    /** 0 = ohne Ende */
    hours: z.number().min(0).max(24 * 60).default(24),
    /** Wer beim Veröffentlichen gepingt wird (weggelassen = Standard aus den Einstellungen) */
    ping: pingSchemaOpt,
  })
  .refine((v) => v.maxChoices <= v.options.length, { message: 'Mehr Auswahlmöglichkeiten als Antworten', path: ['maxChoices'] });
export type PollInput = z.infer<typeof pollInputSchema>;

export interface PollTally {
  counts: number[];
  voters: number;
  percents: number[];
}

/** Zählt Stimmen je Antwort; Prozente beziehen sich auf die Zahl der Teilnehmer. */
export function tallyPoll(optionCount: number, votes: { choices: number[] }[]): PollTally {
  const counts = Array.from({ length: optionCount }, () => 0);
  for (const v of votes) for (const c of new Set(v.choices)) if (c >= 0 && c < optionCount) counts[c]! += 1;
  const voters = votes.length;
  return { counts, voters, percents: counts.map((c) => (voters ? Math.round((c / voters) * 100) : 0)) };
}

export function progressBar(percent: number, width = 14): string {
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width);
  return '▰'.repeat(filled) + '▱'.repeat(width - filled);
}

/** Wendet einen Klick auf eine Antwort an (Mehrfachauswahl: an/aus, sonst ersetzen). */
export function togglePollChoice(current: number[], choice: number, maxChoices: number): { choices: number[]; error?: string } {
  if (maxChoices <= 1) return { choices: current.length === 1 && current[0] === choice ? [] : [choice] };
  if (current.includes(choice)) return { choices: current.filter((c) => c !== choice) };
  if (current.length >= maxChoices) return { choices: current, error: `Du kannst höchstens ${maxChoices} Antworten wählen. Klicke eine gewählte Antwort erneut, um sie abzuwählen.` };
  return { choices: [...current, choice].sort((a, b) => a - b) };
}

// ─────────────── Reputation ───────────────

/** Prüft die Wartezeiten. Gibt eine Fehlermeldung oder null zurück. */
export function repCooldownError(
  lastAny: Date | null,
  lastSameTarget: Date | null,
  cfg: { cooldownHours: number; sameTargetHours: number },
  now = new Date(),
): string | null {
  const wait = (since: Date, hours: number) => since.getTime() + hours * 3_600_000 - now.getTime();
  if (lastAny && cfg.cooldownHours && wait(lastAny, cfg.cooldownHours) > 0) return `Du kannst erst <t:${Math.floor((lastAny.getTime() + cfg.cooldownHours * 3_600_000) / 1000)}:R> wieder Reputation vergeben.`;
  if (lastSameTarget && cfg.sameTargetHours && wait(lastSameTarget, cfg.sameTargetHours) > 0) return `Dieser Person kannst du erst <t:${Math.floor((lastSameTarget.getTime() + cfg.sameTargetHours * 3_600_000) / 1000)}:R> wieder Reputation geben.`;
  return null;
}

/** Erkennt „Danke @Name“: liefert true, wenn ein Dankeswort als eigenes Wort vorkommt. */
export function containsThanks(content: string, words: string[]): boolean {
  const text = content.toLowerCase().replace(/<@!?\d+>/g, ' ');
  return words.some((w) => {
    const word = w.trim().toLowerCase();
    if (!word) return false;
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'u').test(text);
  });
}

/** Belohnungsrollen, die bei einem Stand erreicht sind. */
export function reachedRewards<T extends { roleId: string }>(rewards: (T & Record<string, unknown>)[], key: string, value: number): string[] {
  return rewards.filter((r) => Number(r[key]) <= value).map((r) => r.roleId);
}

// ─────────────── Einladungen ───────────────

/** Findet die Einladung, deren Nutzungszähler gestiegen ist (oder die mit genau einer Nutzung verschwunden ist). */
export function findUsedInvite(before: Map<string, { uses: number; maxUses: number; inviterId: string | null }>, after: Map<string, { uses: number; inviterId: string | null }>): { code: string; inviterId: string | null } | null {
  const grown: { code: string; inviterId: string | null }[] = [];
  for (const [code, a] of after) {
    const b = before.get(code);
    if ((b?.uses ?? 0) < a.uses) grown.push({ code, inviterId: a.inviterId });
  }
  if (grown.length === 1) return grown[0]!;
  if (grown.length > 1) return null; // nicht eindeutig
  // Einmal-Einladungen verschwinden nach der Nutzung
  const vanished = [...before.entries()].filter(([code, b]) => !after.has(code) && b.maxUses > 0 && b.uses + 1 >= b.maxUses);
  return vanished.length === 1 ? { code: vanished[0]![0], inviterId: vanished[0]![1].inviterId } : null;
}

export interface InviteStats {
  total: number;
  left: number;
  fake: number;
  net: number;
}

export function inviteStats(rows: { leftAt: Date | null; fake: boolean }[]): InviteStats {
  const left = rows.filter((r) => r.leftAt).length;
  const fake = rows.filter((r) => r.fake && !r.leftAt).length;
  return { total: rows.length, left, fake, net: rows.length - left - fake };
}

// ─────────────── Team-Manager ───────────────

export const applicationFormSchema = z.object({
  name: z.string().min(1).max(45),
  description: z.string().max(1500).optional().default(''),
  questions: z
    .array(
      z.object({
        label: z.string().min(1).max(45),
        placeholder: z.string().max(100).optional().default(''),
        long: z.boolean().default(true),
        required: z.boolean().default(true),
      }),
    )
    .min(1, 'Mindestens eine Frage')
    .max(5, 'Discord erlaubt höchstens 5 Fragen pro Formular'),
  panelChannelId: snowflake.nullable().optional().default(null),
  reviewChannelId: snowflake.nullable().optional().default(null),
  acceptRoleIds: z.array(snowflake).max(10).default(() => []),
  open: z.boolean().default(true),
  cooldownDays: z.number().int().min(0).max(365).default(7),
});
export type ApplicationFormInput = z.infer<typeof applicationFormSchema>;

export const taskInputSchema = z.object({
  title: z.string().min(1).max(150),
  description: z.string().max(2000).optional().default(''),
  assigneeId: snowflake.nullable().optional().default(null),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  dueAt: z.coerce.date().nullable().optional().default(null),
  status: z.enum(['TODO', 'DOING', 'DONE']).default('TODO'),
});

export function shiftMinutes(startedAt: Date, endedAt: Date, maxHours: number): number {
  return Math.max(0, Math.min(Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000), maxHours * 60));
}

export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}

// ─────────────── Backup ───────────────

export interface BackupRole {
  id: string;
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissions: string;
  position: number;
}

export interface BackupOverwrite {
  /** Rollenname (für @everyone: "@everyone") oder Mitglieds-ID */
  target: string;
  type: 'role' | 'member';
  allow: string;
  deny: string;
}

export interface BackupChannel {
  id: string;
  name: string;
  type: number;
  parent: string | null;
  position: number;
  topic: string | null;
  nsfw: boolean;
  rateLimit: number;
  bitrate: number | null;
  userLimit: number | null;
  overwrites: BackupOverwrite[];
}

export interface BackupData {
  version: 1;
  guild: { name: string; verificationLevel: number; explicitContentFilter: number; defaultMessageNotifications: number; afkTimeout: number; afkChannel: string | null; systemChannel: string | null };
  roles: BackupRole[];
  channels: BackupChannel[];
  modules: { moduleKey: string; enabled: boolean; config: unknown }[];
}

export interface RestorePlan {
  createRoles: BackupRole[];
  createCategories: BackupChannel[];
  createChannels: BackupChannel[];
  existingRoles: number;
  existingChannels: number;
}

/**
 * Plant eine sichere Wiederherstellung: Es wird nur angelegt, was (nach Name und Typ) fehlt.
 * Nichts wird gelöscht oder überschrieben.
 */
export function planRestore(data: BackupData, current: { roles: { name: string }[]; channels: { name: string; type: number; parentName: string | null }[] }): RestorePlan {
  const roleNames = new Set(current.roles.map((r) => r.name));
  const chanKey = (name: string, type: number, parent: string | null) => `${type}:${parent ?? ''}:${name}`;
  const chans = new Set(current.channels.map((c) => chanKey(c.name, c.type, c.parentName)));
  const createRoles = data.roles.filter((r) => r.name !== '@everyone' && !roleNames.has(r.name)).sort((a, b) => a.position - b.position);
  const categories = data.channels.filter((c) => c.type === 4);
  const createCategories = categories.filter((c) => !chans.has(chanKey(c.name, 4, null)));
  const createChannels = data.channels.filter((c) => c.type !== 4 && !chans.has(chanKey(c.name, c.type, c.parent))).sort((a, b) => a.position - b.position);
  return {
    createRoles,
    createCategories,
    createChannels,
    existingRoles: data.roles.length - createRoles.length,
    existingChannels: data.channels.length - createCategories.length - createChannels.length,
  };
}

// ─────────────── Social Feed ───────────────

export const FEED_TYPES = ['youtube', 'reddit', 'github', 'rss'] as const;
export type FeedType = (typeof FEED_TYPES)[number];

export const feedInputSchema = z.object({
  type: z.enum(FEED_TYPES),
  source: z.string().min(2).max(500),
  channelId: snowflake,
  template: z.string().min(1).max(1000).default('{title}\n{url}'),
  pingRoleId: snowflake.nullable().optional().default(null),
  ping: pingSchema,
  enabled: z.boolean().default(true),
});

/**
 * Übersetzt die Eingabe in eine Feed-Adresse.
 * Für YouTube-Handles (@name) wird `needsLookup` geliefert – die Kanal-ID muss erst nachgeschlagen werden.
 */
export function resolveFeedSource(type: FeedType, source: string): { url: string; needsLookup?: boolean; label: string } {
  const s = source.trim();
  if (type === 'youtube') {
    const id = /(UC[\w-]{22})/.exec(s)?.[1];
    if (id) return { url: `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, label: id };
    const handle = /(?:youtube\.com\/)?@([\w.-]{3,100})/.exec(s)?.[1];
    if (handle) return { url: `https://www.youtube.com/@${handle}`, needsLookup: true, label: `@${handle}` };
    throw new Error('Gib die Kanal-Adresse (youtube.com/@name oder youtube.com/channel/UC…) an.');
  }
  if (type === 'reddit') {
    const sub = /(?:reddit\.com\/)?r\/([\w]{2,30})/i.exec(s)?.[1] ?? (/^[\w]{2,30}$/.test(s) ? s : null);
    if (!sub) throw new Error('Gib den Subreddit an, z. B. r/de oder reddit.com/r/de.');
    return { url: `https://www.reddit.com/r/${sub}/new/.rss`, label: `r/${sub}` };
  }
  if (type === 'github') {
    const m = /(?:github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/|$)/.exec(s);
    if (!m) throw new Error('Gib das Repository an, z. B. owner/repo oder github.com/owner/repo.');
    return { url: `https://github.com/${m[1]}/${m[2]}/releases.atom`, label: `${m[1]}/${m[2]}` };
  }
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new Error('Gib eine vollständige Feed-Adresse an (https://…).');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Nur http- und https-Adressen sind erlaubt.');
  return { url: url.toString(), label: url.hostname };
}

/** Sucht die Kanal-ID in einer YouTube-Kanalseite. */
export function extractYoutubeChannelId(html: string): string | null {
  return /"(?:channelId|externalId)":"(UC[\w-]{22})"/.exec(html)?.[1] ?? /channel_id=(UC[\w-]{22})/.exec(html)?.[1] ?? null;
}

export interface FeedItem {
  id: string;
  title: string;
  url: string;
  author: string | null;
  published: string | null;
  thumbnail: string | null;
}

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .trim();
}

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? decode(m[1]!) : null;
}

function attr(block: string, name: string, attribute: string, where?: RegExp): string | null {
  const re = new RegExp(`<${name}\\b([^>]*?)/?>`, 'gi');
  for (const m of block.matchAll(re)) {
    if (where && !where.test(m[1]!)) continue;
    const a = new RegExp(`${attribute}="([^"]*)"`, 'i').exec(m[1]!);
    if (a) return decode(a[1]!);
  }
  return null;
}

/** Minimaler RSS-2.0-/Atom-Parser (ohne externe Abhängigkeit). Neueste Einträge zuerst. */
export function parseFeed(xml: string): { title: string | null; items: FeedItem[] } {
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = [...xml.matchAll(isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi)].map((m) => m[0]);
  const head = xml.slice(0, Math.max(0, xml.search(isAtom ? /<entry[\s>]/i : /<item[\s>]/i)) || xml.length);
  const items = blocks.map((b): FeedItem => {
    const url = isAtom ? (attr(b, 'link', 'href', /rel="alternate"/) ?? attr(b, 'link', 'href') ?? '') : (tag(b, 'link') ?? attr(b, 'link', 'href') ?? '');
    const id = tag(b, isAtom ? 'id' : 'guid') ?? url ?? tag(b, 'title') ?? '';
    return {
      id: id.slice(0, 300),
      title: (tag(b, 'title') ?? '(ohne Titel)').replace(/<[^>]+>/g, '').slice(0, 256),
      url,
      author: tag(b, 'name') ?? tag(b, 'dc:creator') ?? tag(b, 'author'),
      published: tag(b, isAtom ? 'published' : 'pubDate') ?? tag(b, 'updated'),
      thumbnail: attr(b, 'media:thumbnail', 'url') ?? attr(b, 'media:content', 'url', /image|medium="image"/) ?? attr(b, 'enclosure', 'url', /type="image/) ?? null,
    };
  });
  return { title: tag(head, 'title'), items: items.filter((i) => i.id) };
}

/** Neue Einträge seit dem letzten Abruf (älteste zuerst, damit die Reihenfolge im Kanal stimmt). */
export function newFeedItems(items: FeedItem[], seen: string[], max: number): FeedItem[] {
  const known = new Set(seen);
  return items.filter((i) => !known.has(i.id)).slice(0, max).reverse();
}

export function renderFeedTemplate(template: string, item: FeedItem, feedTitle: string | null): string {
  const vars: Record<string, string> = { title: item.title, url: item.url, author: item.author ?? '', feed: feedTitle ?? '', date: item.published ?? '' };
  return template.replace(/\\n/g, '\n').replace(/\{(title|url|author|feed|date)\}/g, (_, k: string) => vars[k] ?? '').slice(0, 2000);
}
