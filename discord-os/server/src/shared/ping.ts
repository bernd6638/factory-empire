import { z } from 'zod';
import { EMPTY_PING, type Ping } from './pingCore';

/**
 * Wer bei einer Bot-Nachricht gepingt wird: beliebige Rollen, einzelne Mitglieder und optional @everyone/@here.
 * Wird überall genutzt, wo das Dashboard Nachrichten verschickt (Nachrichten, Tickets, Giveaways, Umfragen, Wahlen, Feeds …).
 */

export * from './pingCore';

const id = z.string().regex(/^\d{15,22}$/, 'Ungültige Discord-ID');

export const pingSchema = z
  .object({
    roleIds: z.array(id).max(20).default(() => []),
    userIds: z.array(id).max(25).default(() => []),
    everyone: z.enum(['none', 'here', 'everyone']).default('none'),
  })
  .prefault({});

/** Liest gespeicherte Werte tolerant (fehlende/kaputte Felder → leer). */
export function toPing(raw: unknown): Ping {
  const r = pingSchema.safeParse(raw ?? {});
  return r.success ? r.data : { ...EMPTY_PING };
}

/**
 * Ping eines einzelnen Eintrags (Giveaway, Umfrage …). Wurde beim Erstellen nichts festgelegt
 * (ältere Einträge, gespeichert als {}), gilt der Standard aus den Moduleinstellungen.
 */
export function itemPing(raw: unknown, fallback: Ping | null): Ping {
  if (raw && typeof raw === 'object' && 'everyone' in raw) return toPing(raw);
  return fallback ?? { ...EMPTY_PING };
}
