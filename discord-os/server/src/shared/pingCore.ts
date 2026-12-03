/**
 * Ping-Logik ohne Abhängigkeiten (auch im Dashboard nutzbar). Schema und Validierung: ping.ts.
 */

export type Ping = {
  roleIds: string[];
  userIds: string[];
  everyone: 'none' | 'here' | 'everyone';
};

export const EMPTY_PING: Ping = { roleIds: [], userIds: [], everyone: 'none' };

/** Fügt mehrere Ping-Angaben zusammen (z. B. Modul-Standard + Auswahl beim Erstellen). */
export function mergePings(...pings: (Partial<Ping> | null | undefined)[]): Ping {
  const out: Ping = { roleIds: [], userIds: [], everyone: 'none' };
  for (const p of pings) {
    if (!p) continue;
    out.roleIds.push(...(p.roleIds ?? []));
    out.userIds.push(...(p.userIds ?? []));
    if (p.everyone === 'everyone' || (p.everyone === 'here' && out.everyone === 'none')) out.everyone = p.everyone;
  }
  out.roleIds = [...new Set(out.roleIds)].slice(0, 20);
  out.userIds = [...new Set(out.userIds)].slice(0, 25);
  return out;
}

/** Alte Einstellung „eine Rolle pingen“ in das neue Format übernehmen. */
export function legacyRole(roleId: string | null | undefined): Ping | null {
  return roleId ? { roleIds: [roleId], userIds: [], everyone: 'none' } : null;
}

export function hasPing(p: Ping | null | undefined): boolean {
  return !!p && (p.roleIds.length > 0 || p.userIds.length > 0 || p.everyone !== 'none');
}

/** Text mit den Erwähnungen, z. B. "@everyone <@&123> <@456>". */
export function pingText(p: Ping | null | undefined): string {
  if (!p) return '';
  return [p.everyone === 'everyone' ? '@everyone' : p.everyone === 'here' ? '@here' : '', ...p.roleIds.map((r) => `<@&${r}>`), ...p.userIds.map((u) => `<@${u}>`)].filter(Boolean).join(' ');
}

export interface AllowedMentions {
  parse?: ('users' | 'roles' | 'everyone')[];
  roles?: string[];
  users?: string[];
}

/**
 * Erlaubte Erwähnungen genau für die gewählten Pings – andere Erwähnungen im Text lösen keinen Ping aus.
 * `extraUsers` erlaubt zusätzlich z. B. den Ticket-Ersteller.
 */
export function pingAllowed(p: Ping | null | undefined, extra: { users?: string[]; roles?: string[] } = {}): AllowedMentions {
  const users = [...new Set([...(p?.userIds ?? []), ...(extra.users ?? [])])].slice(0, 100);
  const roles = [...new Set([...(p?.roleIds ?? []), ...(extra.roles ?? [])])].slice(0, 100);
  return { parse: p && p.everyone !== 'none' ? ['everyone'] : [], users, roles };
}

/** Stellt die Pings vor einen Text (mit Zeilenumbruch, wenn es ein längerer Text ist). */
export function withPing(p: Ping | null | undefined, text?: string | null): string | undefined {
  const ping = pingText(p);
  const body = (text ?? '').trim();
  if (!ping) return body || undefined;
  if (!body) return ping;
  return body.length > 80 || body.includes('\n') ? `${ping}\n${body}` : `${ping} ${body}`;
}

/** Standard-Ping eines Moduls: alte Einzelrolle + neue Auswahl. */
export function defaultPing(cfg: { pingRoleId?: string | null; ping?: Partial<Ping> | null }): Ping {
  return mergePings(legacyRole(cfg.pingRoleId), cfg.ping);
}
