/**
 * Welche Live-Ereignisse als Benachrichtigung gelten – gemeinsam genutzt von der Glocke im Dashboard
 * und den Push-Benachrichtigungen (Desktop/Handy).
 */

export const NOTICE_KINDS = {
  raid: { label: 'Raid-Alarm', description: 'Viele Beitritte in kurzer Zeit' },
  mod: { label: 'Moderation', description: 'Bans, Kicks, Timeouts, Verwarnungen' },
  automod: { label: 'Auto-Mod', description: 'Automatisch gelöschte Nachrichten' },
  ticket: { label: 'Tickets', description: 'Neue Support-Tickets' },
  application: { label: 'Bewerbungen', description: 'Neue Bewerbungen im Team-Manager' },
  suggestion: { label: 'Vorschläge', description: 'Neue Vorschläge der Community' },
  election: { label: 'Wahlen', description: 'Wahl- und Beschluss-Ergebnisse' },
  giveaway: { label: 'Giveaways', description: 'Beendete Gewinnspiele' },
  automation: { label: 'Automatisierungen', description: 'Fehlgeschlagene Regeln' },
} as const;
export type NoticeKind = keyof typeof NOTICE_KINDS;
export const NOTICE_KIND_KEYS = Object.keys(NOTICE_KINDS) as NoticeKind[];

/** Standardauswahl für Push – Auto-Mod-Meldungen sind oft zu häufig. */
export const DEFAULT_PUSH_KINDS: NoticeKind[] = ['raid', 'mod', 'ticket', 'application', 'suggestion', 'election', 'giveaway', 'automation'];

export const NOTICE_EVENT_TYPES = ['mod.case', 'automod', 'raid', 'ticket.created', 'giveaway.updated', 'automation.run', 'suggestion.new', 'staff.application', 'election.updated', 'resolution.updated'] as const;

export interface NoticeData {
  kind: NoticeKind;
  title: string;
  body: string;
  /** Pfad relativ zu /guild/:id/ */
  link?: string;
}

const CASE: Record<string, string> = { WARN: 'Verwarnung', TIMEOUT: 'Timeout', UNTIMEOUT: 'Timeout aufgehoben', KICK: 'Kick', BAN: 'Bann', UNBAN: 'Entbannung', NOTE: 'Notiz' };

/* eslint-disable @typescript-eslint/no-explicit-any */
export function toNotice(type: string, d: any): NoticeData | null {
  if (!d || typeof d !== 'object') return null;
  switch (type) {
    case 'mod.case':
      if (!d.active && d.type === 'WARN') return null;
      return { kind: 'mod', title: `Fall #${d.caseNumber}: ${CASE[d.type] ?? d.type}`, body: `${d.userTag ?? d.userId}${d.reason ? ` – ${d.reason}` : ''}`, link: 'moderation' };
    case 'automod':
      return { kind: 'automod', title: `Auto-Mod: ${d.label}`, body: `${d.username} · Aktion: ${d.action}`, link: 'logs' };
    case 'raid':
      return { kind: 'raid', title: '🚨 Raid erkannt', body: `${d.joins} Beitritte in ${d.intervalSeconds}s – Sperre ${d.lockdownMinutes} Min.`, link: 'moderation' };
    case 'ticket.created':
      return { kind: 'ticket', title: `Neues Ticket #${d.number}`, body: d.subject ?? `von ${d.ownerTag ?? 'Unbekannt'}`, link: `tickets?ticket=${d.id}` };
    case 'giveaway.updated':
      if (!d.ended) return null;
      return { kind: 'giveaway', title: 'Gewinnspiel beendet', body: d.winners?.length ? `${d.winners.length} Gewinner gezogen` : 'Keine gültigen Teilnehmer', link: 'giveaways' };
    case 'automation.run':
      if (!d.error) return null;
      return { kind: 'automation', title: `Automatisierung „${d.name}“ fehlgeschlagen`, body: String(d.error), link: 'automations' };
    case 'suggestion.new':
      return { kind: 'suggestion', title: `Neuer Vorschlag #${d.number}`, body: `${d.username ? `${d.username}: ` : ''}${d.content ?? ''}`.slice(0, 180), link: 'suggestions' };
    case 'staff.application':
      if (!d.isNew) return null;
      return { kind: 'application', title: 'Neue Bewerbung', body: `${d.username ?? 'Jemand'} – ${d.form ?? 'Bewerbung'}`, link: 'staff?tab=applications' };
    case 'election.updated':
      if (!d.ended) return null;
      return { kind: 'election', title: `Wahl beendet: ${d.title ?? ''}`.trim(), body: d.winnerNames?.length ? `Gewählt: ${d.winnerNames.join(', ')}` : 'Ergebnis ist da', link: 'elections' };
    case 'resolution.updated':
      if (d.status !== 'ENDED') return null;
      return { kind: 'election', title: `Beschluss ${d.passed ? 'angenommen' : 'abgelehnt'}`, body: d.title ?? '', link: 'elections' };
    default:
      return null;
  }
}
