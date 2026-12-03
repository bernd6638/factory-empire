/**
 * Welche Live-Ereignisse als Benachrichtigung gelten – gemeinsam genutzt von der Glocke im Dashboard
 * und den Push-Benachrichtigungen (Desktop/Handy).
 */

export const NOTICE_KINDS = {
  raid: { label: 'Raid-Alarm', description: 'Viele Beitritte in kurzer Zeit' },
  mod: { label: 'Moderation', description: 'Bans, Kicks, Timeouts, Verwarnungen' },
  automod: { label: 'Auto-Mod', description: 'Automatisch gelöschte Nachrichten' },
  ticket: { label: 'Tickets', description: 'Neue und geschlossene Tickets' },
  application: { label: 'Team', description: 'Bewerbungen, Schichten, Aufgaben' },
  suggestion: { label: 'Vorschläge', description: 'Neue Vorschläge und Entscheidungen' },
  election: { label: 'Wahlen & Umfragen', description: 'Ergebnisse von Wahlen, Beschlüssen und Umfragen' },
  giveaway: { label: 'Giveaways', description: 'Gestartete und beendete Gewinnspiele' },
  members: { label: 'Mitglieder', description: 'Beitritte und Abgänge, Verifizierungen' },
  community: { label: 'Community', description: 'Level-Ups, Reputation, Starboard, Economy' },
  voice: { label: 'Voice', description: 'Sprachkanäle und KI-Sprach-Bot' },
  feeds: { label: 'Feeds & Posts', description: 'Social-Feed-Beiträge, Rückblicke, Berichte' },
  system: { label: 'System', description: 'Backups, fehlgeschlagene Automatisierungen, Bot auf neuem Server' },
  log: { label: 'Server-Protokoll', description: 'Alles andere: gelöschte/bearbeitete Nachrichten, Rollen, Kanäle, Bot-Nachrichten' },
  automation: { label: 'Automatisierungen', description: 'Ausgeführte und fehlgeschlagene Regeln' },
} as const;
export type NoticeKind = keyof typeof NOTICE_KINDS;
export const NOTICE_KIND_KEYS = Object.keys(NOTICE_KINDS) as NoticeKind[];

/** Standard: wirklich alles. */
export const DEFAULT_PUSH_KINDS: NoticeKind[] = [...NOTICE_KIND_KEYS];

export const NOTICE_EVENT_TYPES = [
  'mod.case', 'automod', 'raid', 'ticket.created', 'ticket.updated', 'giveaway.updated', 'automation.run', 'suggestion.new', 'suggestion.updated',
  'staff.application', 'staff.shift', 'staff.task', 'election.updated', 'resolution.updated', 'poll.updated', 'member.join', 'member.leave',
  'verification.done', 'verification.kicked', 'level.up', 'reputation.given', 'starboard.new', 'economy.purchase', 'economy.trade', 'voice.created',
  'voiceai.session', 'feed.posted', 'recap.posted', 'serverstats.report', 'backup.created', 'backup.restored', 'guild.joined', 'log',
] as const;

/** Protokoll-Einträge, für die es schon eine eigene, genauere Meldung gibt (keine doppelten Benachrichtigungen). */
const LOG_COVERED = new Set(['mod_action', 'WARN', 'TIMEOUT', 'UNTIMEOUT', 'KICK', 'BAN', 'UNBAN', 'NOTE', 'raid', 'automod', 'member_join', 'member_leave', 'giveaway', 'election', 'resolution', 'ticket', 'backupRestore']);
const LOG_TITLE: Record<string, string> = {
  messages: '💬 Nachrichten', members: '👤 Mitglieder', roles: '🎭 Rollen', channels: '#️⃣ Kanäle', moderation: '🛡️ Moderation', voice: '🔊 Voice', server: '⚙️ Server',
};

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
    case 'ticket.updated':
      if (d.status !== 'CLOSED') return null;
      return { kind: 'ticket', title: `Ticket #${d.number} geschlossen`, body: d.closeReason ?? d.subject ?? '', link: 'tickets' };
    case 'giveaway.updated':
      if (d.ended) return { kind: 'giveaway', title: 'Gewinnspiel beendet', body: d.winners?.length ? `${d.winners.length} Gewinner gezogen` : 'Keine gültigen Teilnehmer', link: 'giveaways' };
      if (d.reroll?.length) return { kind: 'giveaway', title: 'Ersatzgewinner gezogen', body: `${d.reroll.length} neu gezogen`, link: 'giveaways' };
      return null;
    case 'automation.run':
      if (d.error) return { kind: 'system', title: `Automatisierung „${d.name}“ fehlgeschlagen`, body: String(d.error), link: 'automations' };
      return { kind: 'automation', title: `⚙️ Automatisierung ausgeführt`, body: String(d.name ?? ''), link: 'automations' };
    case 'suggestion.updated':
      return { kind: 'suggestion', title: 'Vorschlag entschieden', body: String(d.status ?? '').replace('APPROVED', 'Angenommen').replace('DENIED', 'Abgelehnt').replace('IMPLEMENTED', 'Umgesetzt').replace('CONSIDERED', 'Wird geprüft').replace('PENDING', 'Offen'), link: 'suggestions' };
    case 'staff.shift':
      return { kind: 'application', title: d.onDuty ? '🟢 Schicht begonnen' : '🔴 Schicht beendet', body: d.minutes ? `${d.minutes} Minuten` : '', link: 'staff' };
    case 'staff.task':
      return d.status === 'DONE' ? { kind: 'application', title: '✅ Aufgabe erledigt', body: `#${d.id}`, link: 'staff?tab=tasks' } : null;
    case 'poll.updated':
      return d.status === 'ENDED' ? { kind: 'election', title: '📊 Umfrage beendet', body: 'Das Ergebnis steht fest', link: 'polls' } : { kind: 'election', title: '📊 Neue Umfrage', body: 'Eine Umfrage wurde gestartet', link: 'polls' };
    case 'member.join':
      return { kind: 'members', title: '📥 Neues Mitglied', body: `${d.displayName ?? d.username ?? 'Jemand'} ist beigetreten (${d.memberCount ?? '?'} Mitglieder)`, link: 'members' };
    case 'member.leave':
      return { kind: 'members', title: '📤 Mitglied gegangen', body: `${d.username ?? 'Jemand'} hat den Server verlassen`, link: 'members' };
    case 'verification.done':
      return { kind: 'members', title: '✅ Verifiziert', body: `${d.username ?? 'Ein Mitglied'} hat sich verifiziert`, link: 'community?tab=verification' };
    case 'verification.kicked':
      return { kind: 'members', title: '👢 Nicht verifiziert – gekickt', body: 'Frist abgelaufen', link: 'community?tab=verification' };
    case 'level.up':
      return { kind: 'community', title: '⬆️ Level-Up', body: `${d.username ?? 'Jemand'} ist jetzt Level ${d.level}`, link: 'leveling' };
    case 'reputation.given':
      return { kind: 'community', title: '💖 Reputation vergeben', body: `Neuer Stand: ${d.total}`, link: 'growth' };
    case 'starboard.new':
      return { kind: 'community', title: '⭐ Neu in der Hall of Fame', body: `${d.stars} Sterne`, link: 'community?tab=starboard' };
    case 'economy.purchase':
      return { kind: 'community', title: '🛒 Einkauf im Shop', body: `${d.qty ?? 1}× ${d.item ?? ''}`.trim(), link: 'economy' };
    case 'economy.trade':
      return { kind: 'community', title: '🤝 Handel abgeschlossen', body: '', link: 'economy' };
    case 'voice.created':
      return { kind: 'voice', title: '🔊 Sprachkanal erstellt', body: String(d.name ?? ''), link: 'voice' };
    case 'voiceai.session':
      return { kind: 'voice', title: d.connected ? '🎙️ KI-Sprach-Bot ist beigetreten' : '🎙️ KI-Sprach-Bot hat den Kanal verlassen', body: String(d.channelName ?? ''), link: 'voiceai' };
    case 'feed.posted':
      return { kind: 'feeds', title: '📰 Neuer Feed-Beitrag gepostet', body: `${d.posted ?? 1} Beitrag/Beiträge`, link: 'feeds' };
    case 'recap.posted':
      return { kind: 'feeds', title: '🎉 Rückblick gepostet', body: String(d.label ?? ''), link: 'recap' };
    case 'serverstats.report':
      return { kind: 'feeds', title: '📊 Wochenbericht gepostet', body: '', link: 'community?tab=stats' };
    case 'backup.created':
      return { kind: 'system', title: '💾 Backup erstellt', body: '', link: 'backups' };
    case 'backup.restored':
      return { kind: 'system', title: '♻️ Backup wiederhergestellt', body: `${d.rolesCreated ?? 0} Rollen, ${d.channelsCreated ?? 0} Kanäle`, link: 'backups' };
    case 'guild.joined':
      return { kind: 'system', title: '🤖 Bot auf neuem Server', body: String(d.name ?? ''), link: '' };
    case 'log':
      if (LOG_COVERED.has(d.type)) return null;
      return { kind: 'log', title: LOG_TITLE[d.category] ?? '📜 Protokoll', body: String(d.summary ?? '').slice(0, 180), link: 'logs' };
    case 'suggestion.new':
      return { kind: 'suggestion', title: `Neuer Vorschlag #${d.number}`, body: `${d.username ? `${d.username}: ` : ''}${d.content ?? ''}`.slice(0, 180), link: 'suggestions' };
    case 'staff.application':
      if (d.isNew) return { kind: 'application', title: 'Neue Bewerbung', body: `${d.username ?? 'Jemand'} – ${d.form ?? 'Bewerbung'}`, link: 'staff?tab=applications' };
      if (d.status === 'ACCEPTED' || d.status === 'DENIED') return { kind: 'application', title: d.status === 'ACCEPTED' ? 'Bewerbung angenommen' : 'Bewerbung abgelehnt', body: `#${d.id}`, link: 'staff?tab=applications' };
      return null;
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
