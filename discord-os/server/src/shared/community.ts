import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { snowflake } from './modules';
import { pingSchema } from './ping';

const pingSchemaOpt = pingSchema.optional();

/**
 * Reine Logik für Wahlen, Beschlüsse, Zähl-Kanal und Statistik-Kanäle (ohne Discord-Abhängigkeit, gut testbar).
 */

// ─────────────── Geheime Stimmabgabe ───────────────

/**
 * Pseudonym eines Wählers für genau eine Abstimmung. Ohne den geheimen Schlüssel lässt sich daraus nicht
 * zurückrechnen, wer abgestimmt hat – Doppelabstimmungen werden trotzdem erkannt.
 */
export function voterHash(secret: string, scope: string, voterId: string): string {
  return createHmac('sha256', secret).update(`${scope}:${voterId}`).digest('hex');
}

// ─────────────── Wahlen ───────────────

export interface CandidateResult {
  userId: string;
  votes: number;
  elected: boolean;
}

/**
 * Zählt die Stimmen aus. Gewählt sind die `seats` Kandidaten mit den meisten Stimmen;
 * bei Gleichstand entscheidet die frühere Kandidatur. Kandidaten ohne Stimme werden nicht gewählt.
 */
export function tallyElection(
  candidates: { userId: string; createdAt: Date }[],
  votes: { candidateIds: string[] }[],
  seats: number,
): CandidateResult[] {
  const counts = new Map(candidates.map((c) => [c.userId, 0]));
  for (const v of votes) {
    for (const id of new Set(v.candidateIds)) if (counts.has(id)) counts.set(id, counts.get(id)! + 1);
  }
  const order = new Map(candidates.map((c) => [c.userId, c.createdAt.getTime()]));
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || order.get(a[0])! - order.get(b[0])! || a[0].localeCompare(b[0]));
  return sorted.map(([userId, n], i) => ({ userId, votes: n, elected: i < seats && n > 0 }));
}

export const electionInputSchema = z
  .object({
    title: z.string().min(1).max(120),
    description: z.string().max(2000).optional().default(''),
    channelId: snowflake,
    roleId: snowflake.nullable().optional().default(null),
    seats: z.number().int().min(1).max(25).default(3),
    votesPerVoter: z.number().int().min(1).max(25).default(1),
    nominationHours: z.number().min(0).max(24 * 30).default(48),
    votingHours: z.number().min(1).max(24 * 30).default(48),
    voterRoleIds: z.array(snowflake).max(20).default(() => []),
    candidateRoleIds: z.array(snowflake).max(20).default(() => []),
    minMemberDays: z.number().int().min(0).max(3650).default(0),
    replaceRole: z.boolean().default(true),
    termDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
    repeatDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
    /** Kandidaten direkt eintragen (z. B. bei Wiederwahl) */
    candidates: z.array(snowflake).max(25).default(() => []),
    /** Wer beim Veröffentlichen gepingt wird (weggelassen = Standard aus den Einstellungen) */
    ping: pingSchemaOpt,
  })
  .refine((v) => v.votesPerVoter <= Math.max(v.seats, 1) || v.votesPerVoter === 1, { message: 'Stimmen pro Person dürfen die Anzahl der Sitze nicht übersteigen', path: ['votesPerVoter'] })
  .refine((v) => !v.repeatDays || v.repeatDays * 24 > v.nominationHours + v.votingHours, { message: 'Der Wiederholungsabstand muss länger als die Wahl selbst sein', path: ['repeatDays'] });
export type ElectionInput = z.infer<typeof electionInputSchema>;

// ─────────────── Beschlüsse ───────────────

export const resolutionInputSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional().default(''),
  channelId: snowflake,
  voterRoleIds: z.array(snowflake).max(20).default(() => []),
  majority: z.enum(['simple', 'two_thirds']).default('simple'),
  /** Mindestanzahl abgegebener Stimmen (inkl. Enthaltungen), 0 = kein Quorum */
  quorum: z.number().int().min(0).max(100_000).default(0),
  hours: z.number().min(0.25).max(24 * 30).default(24),
  /** Wer beim Veröffentlichen gepingt wird (weggelassen = Standard aus den Einstellungen) */
  ping: pingSchemaOpt,
});
export type ResolutionInput = z.infer<typeof resolutionInputSchema>;

export interface ResolutionOutcome {
  passed: boolean;
  quorumReached: boolean;
  total: number;
  reason: string;
}

/** Ergebnis eines Beschlusses. Enthaltungen zählen fürs Quorum, aber nicht für die Mehrheit. */
export function resolutionOutcome(r: { yes: number; no: number; abstain: number; quorum: number; majority: string }): ResolutionOutcome {
  const total = r.yes + r.no + r.abstain;
  const quorumReached = total >= r.quorum;
  if (!quorumReached) return { passed: false, quorumReached, total, reason: `Quorum nicht erreicht (${total}/${r.quorum} Stimmen)` };
  const decisive = r.yes + r.no;
  if (decisive === 0) return { passed: false, quorumReached, total, reason: 'Keine Ja- oder Nein-Stimmen' };
  const passed = r.majority === 'two_thirds' ? r.yes * 3 >= decisive * 2 : r.yes > r.no;
  const label = r.majority === 'two_thirds' ? 'Zwei-Drittel-Mehrheit' : 'einfache Mehrheit';
  return { passed, quorumReached, total, reason: passed ? `Angenommen mit ${label}` : `Abgelehnt – ${label} verfehlt` };
}

// ─────────────── Zähl-Kanal ───────────────

/**
 * Liest eine Zahl aus einer Nachricht. Mit `allowMath` sind einfache Rechnungen erlaubt (z. B. "5*4+1").
 * Gibt null zurück, wenn die Nachricht nicht mit einer Zahl/Rechnung beginnt.
 */
export function parseCount(content: string, allowMath: boolean): number | null {
  const first = content.trim().split(/\s+/)[0] ?? '';
  if (/^\d{1,12}$/.test(first)) return Number(first);
  if (!allowMath || !/^[\d+\-*/x×÷().,]{3,40}$/.test(first)) return null;
  const v = evalMath(first.replace(/[x×]/g, '*').replace(/÷/g, '/').replace(/,/g, '.'));
  return v !== null && Number.isFinite(v) && Number.isInteger(v) && v >= 0 ? v : null;
}

/** Kleiner, sicherer Rechenparser (+ − × ÷ und Klammern) – kein eval. */
export function evalMath(expr: string): number | null {
  let i = 0;
  const peek = () => expr[i];
  const num = (): number | null => {
    if (peek() === '(') {
      i++;
      const v = add();
      if (peek() !== ')') return null;
      i++;
      return v;
    }
    if (peek() === '-') {
      i++;
      const v = num();
      return v === null ? null : -v;
    }
    const m = /^\d+(\.\d+)?/.exec(expr.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const mul = (): number | null => {
    let v = num();
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const op = expr[i++];
      const r = num();
      if (r === null || (op === '/' && r === 0)) return null;
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const add = (): number | null => {
    let v = mul();
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const op = expr[i++];
      const r = mul();
      if (r === null) return null;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = add();
  return i === expr.length ? v : null;
}

export interface CountingState {
  current: number;
  lastUserId: string | null;
  highscore: number;
  highscoreAt: string | null;
  fails: number;
  total: number;
}

export const EMPTY_COUNTING: CountingState = { current: 0, lastUserId: null, highscore: 0, highscoreAt: null, fails: 0, total: 0 };

export type CountResult = { ok: true; state: CountingState; record: boolean } | { ok: false; reason: 'wrong' | 'twice'; expected: number; state: CountingState };

/** Wendet einen Zählversuch auf den Zustand an. */
export function applyCount(state: CountingState, userId: string, value: number, opts: { allowSameUserTwice: boolean; resetOnFail: boolean }, now = new Date()): CountResult {
  const expected = state.current + 1;
  const fail = (reason: 'wrong' | 'twice'): CountResult => ({
    ok: false,
    reason,
    expected,
    state: { ...state, fails: state.fails + 1, current: opts.resetOnFail ? 0 : state.current, lastUserId: opts.resetOnFail ? null : state.lastUserId },
  });
  if (!opts.allowSameUserTwice && state.lastUserId === userId) return fail('twice');
  if (value !== expected) return fail('wrong');
  const record = value > state.highscore;
  return {
    ok: true,
    record,
    state: { ...state, current: value, lastUserId: userId, total: state.total + 1, highscore: record ? value : state.highscore, highscoreAt: record ? now.toISOString() : state.highscoreAt },
  };
}

// ─────────────── Statistik-Kanäle ───────────────

export const STAT_VARIABLES = [
  { key: '{members}', description: 'Mitglieder gesamt' },
  { key: '{humans}', description: 'Menschen (ohne Bots)' },
  { key: '{bots}', description: 'Bots' },
  { key: '{online}', description: 'Online (benötigt Presence-Intent, sonst „Im Voice“)' },
  { key: '{voice}', description: 'Gerade in Sprachkanälen' },
  { key: '{boosts}', description: 'Server-Boosts' },
  { key: '{boostTier}', description: 'Boost-Stufe' },
  { key: '{channels}', description: 'Kanäle' },
  { key: '{roles}', description: 'Rollen' },
  { key: '{messagesToday}', description: 'Nachrichten heute' },
  { key: '{record}', description: 'Zähl-Rekord' },
] as const;

/** Füllt eine Statistik-Vorlage und kürzt auf die erlaubte Kanalnamen-Länge (100 Zeichen). */
export function renderStatName(template: string, vars: Record<string, number | string>): string {
  const out = template.replace(/\{([a-zA-Z]+)\}/g, (m, k: string) => {
    const v = vars[k];
    return v === undefined ? m : typeof v === 'number' ? v.toLocaleString('de-DE') : v;
  });
  return out.trim().slice(0, 100) || '—';
}

// ─────────────── Wochenbericht ───────────────

/** Liefert Wochentag (0 = So) und Stunde in einer Zeitzone. */
export function zonedParts(date: Date, timeZone: string): { weekday: number; hour: number; dateKey: string } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { weekday, hour: Number(get('hour')) % 24, dateKey: `${get('year')}-${get('month')}-${get('day')}` };
}

/** Ist jetzt der Zeitpunkt für den Wochenbericht? (genau in der eingestellten Stunde) */
export function isReportDue(now: Date, cfg: { weekday: number; hour: number }, timeZone: string, lastSentKey: string | null): { due: boolean; key: string } {
  const p = zonedParts(now, timeZone);
  return { due: p.weekday === cfg.weekday && p.hour === cfg.hour && lastSentKey !== p.dateKey, key: p.dateKey };
}

/** Prozentuale Veränderung, gerundet (null, wenn kein Vergleichswert). */
export function percentChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

// ─────────────── Reaktionsrollen ───────────────

export const rolePanelInputSchema = z.object({
  channelId: snowflake,
  title: z.string().min(1).max(256),
  description: z.string().max(2000).optional().default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#5865ff'),
  style: z.enum(['buttons', 'select']).default('buttons'),
  behavior: z.enum(['toggle', 'unique', 'add']).default('toggle'),
  roles: z
    .array(
      z.object({
        roleId: snowflake,
        label: z.string().min(1).max(80),
        emoji: z.string().max(64).optional().default(''),
        description: z.string().max(100).optional().default(''),
      }),
    )
    .min(1, 'Mindestens eine Rolle')
    .max(25, 'Höchstens 25 Rollen'),
});
export type RolePanelInput = z.infer<typeof rolePanelInputSchema>;

/**
 * Berechnet, welche Rollen ein Mitglied nach einer Auswahl erhält bzw. verliert.
 * `selected` = vom Mitglied gewählte Rollen dieses Panels, `has` = Panel-Rollen, die es bereits besitzt.
 */
export function roleChanges(behavior: string, panelRoleIds: string[], has: string[], selected: string[], mode: 'click' | 'select'): { add: string[]; remove: string[] } {
  const hasSet = new Set(has);
  if (mode === 'select') {
    const pick = behavior === 'unique' ? selected.slice(0, 1) : selected;
    const pickSet = new Set(pick);
    const add = pick.filter((r) => !hasSet.has(r));
    const remove = behavior === 'add' ? [] : panelRoleIds.filter((r) => hasSet.has(r) && !pickSet.has(r));
    return { add, remove };
  }
  const role = selected[0];
  if (!role) return { add: [], remove: [] };
  if (hasSet.has(role)) return behavior === 'add' ? { add: [], remove: [] } : { add: [], remove: [role] };
  const remove = behavior === 'unique' ? panelRoleIds.filter((r) => r !== role && hasSet.has(r)) : [];
  return { add: [role], remove };
}

// ─────────────── Verifizierung ───────────────

const CAPTCHA_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Zufälliger, gut lesbarer Code (ohne 0/O/1/I). */
export function captchaCode(length = 5, rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < length; i++) s += CAPTCHA_CHARS[Math.floor(rand() * CAPTCHA_CHARS.length)];
  return s;
}
