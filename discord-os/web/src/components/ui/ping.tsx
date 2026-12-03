import { useQuery } from '@tanstack/react-query';
import { AtSign, BellOff, Megaphone, Radio, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { mergePings, type Ping } from '@shared/pingCore';
import { api } from '../../lib/api';
import { cn } from '../../lib/format';
import { useGuildId, useLookup, useModuleConfig } from '../../hooks/guild';
import type { ModuleKey } from '../../lib/types';
import { Avatar } from './core';
import { MultiRoleSelect } from './pickers';
import { MemberSearch } from './member';

export type { Ping };
export const NO_PING: Ping = { roleIds: [], userIds: [], everyone: 'none' };

/** Namen zu Mitglieds-IDs (aus den gespeicherten Profilen). */
function useMemberNames(ids: string[]) {
  const guildId = useGuildId();
  const key = [...ids].sort().join(',');
  const { data } = useQuery({
    queryKey: ['member-lookup', guildId, key],
    queryFn: () => api.get<{ id: string; username: string | null; avatarUrl: string }[]>(`/guilds/${guildId}/members/lookup?ids=${key}`),
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
  });
  return useMemo(() => new Map((data ?? []).map((m) => [m.id, m])), [data]);
}

/** Modul-Einstellung lesen: alte Einzelrolle („pingRoleId“) + neue Auswahl. */
export function configPing(c: { pingRoleId?: string | null; ping?: Ping }): Ping {
  return mergePings(c.pingRoleId ? { roleIds: [c.pingRoleId] } : null, c.ping);
}

const MODES: { id: Ping['everyone']; label: string; hint: string; icon: typeof AtSign }[] = [
  { id: 'none', label: 'Kein @everyone', hint: 'Nur die unten gewählten Rollen und Mitglieder', icon: BellOff },
  { id: 'here', label: '@here', hint: 'Alle, die gerade online sind', icon: Radio },
  { id: 'everyone', label: '@everyone', hint: 'Wirklich alle Mitglieder', icon: Megaphone },
];

/**
 * Auswahl, wer gepingt wird: @everyone/@here, beliebig viele Rollen und einzelne Mitglieder.
 * Wird überall verwendet, wo der Bot Nachrichten schreibt.
 */
export function PingPicker({ value, onChange, compact }: { value: Ping | null | undefined; onChange: (v: Ping) => void; compact?: boolean }) {
  const v = value ?? NO_PING;
  const names = useMemberNames(v.userIds);
  const lookup = useLookup();
  const nonMentionable = v.roleIds.filter((r) => lookup.role(r) && !lookup.role(r)!.mentionable);
  const summary = [v.everyone !== 'none' ? `@${v.everyone}` : '', ...v.roleIds.map((r) => `@${lookup.roleName(r)}`), ...v.userIds.map((u) => `@${names.get(u)?.username ?? u}`)].filter(Boolean);

  return (
    <div className="space-y-3 rounded-xl border border-line/70 bg-white/[0.015] p-3">
      <div className="grid grid-cols-3 gap-1.5">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            title={m.hint}
            onClick={() => onChange({ ...v, everyone: m.id })}
            className={cn('flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition', v.everyone === m.id ? (m.id === 'none' ? 'border-line-strong bg-panel-3 text-fg' : 'border-amber-500/50 bg-amber-500/10 text-amber-200') : 'border-line text-fg-muted hover:text-fg')}
          >
            <m.icon className="h-3.5 w-3.5" />
            {m.label}
          </button>
        ))}
      </div>
      <div className={cn('grid gap-3', !compact && 'sm:grid-cols-2')}>
        <div>
          <div className="mb-1 text-xs text-fg-subtle">Rollen pingen</div>
          <MultiRoleSelect value={v.roleIds} onChange={(roleIds) => onChange({ ...v, roleIds: roleIds.slice(0, 20) })} placeholder="Keine Rollen" />
        </div>
        <div>
          <div className="mb-1 text-xs text-fg-subtle">Einzelne Mitglieder pingen</div>
          <MemberSearch placeholder="Mitglied suchen …" exclude={v.userIds} onPick={(m) => onChange({ ...v, userIds: [...v.userIds, m.id].slice(0, 25) })} />
          {v.userIds.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {v.userIds.map((u) => {
                const n = names.get(u);
                return (
                  <span key={u} className="flex items-center gap-1.5 rounded-full bg-panel-3 py-0.5 pr-1 pl-0.5 text-xs ring-1 ring-line-strong">
                    <Avatar src={n?.avatarUrl} name={n?.username ?? u} size={18} />
                    {n?.username ?? u}
                    <button type="button" className="rounded-full p-0.5 text-fg-subtle hover:text-fg" onClick={() => onChange({ ...v, userIds: v.userIds.filter((x) => x !== u) })}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div className="flex items-start gap-1.5 text-xs text-fg-muted">
        <AtSign className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {summary.length ? <span>Pingt: <span className="text-fg">{summary.join(', ')}</span></span> : <span>Niemand wird gepingt.</span>}
      </div>
      {(v.everyone !== 'none' || nonMentionable.length > 0) && (
        <div className="text-xs text-amber-300/90">Dafür braucht der Bot die Berechtigung „@everyone, @here und alle Rollen erwähnen“{nonMentionable.length ? ` (nicht erwähnbar: ${nonMentionable.map((r) => lookup.roleName(r)).join(', ')})` : ''}.</div>
      )}
    </div>
  );
}

/** Ping-Auswahl für ein neues Element, vorbelegt mit dem Standard aus den Moduleinstellungen. */
export function useDefaultPing(module: Extract<ModuleKey, 'giveaways' | 'polls' | 'elections' | 'recap'>): [Ping, (p: Ping) => void] {
  const m = useModuleConfig(module);
  const [ping, setPing] = useState<Ping | null>(null);
  const fallback = m.config ? configPing(m.config as { pingRoleId?: string | null; ping?: Ping }) : NO_PING;
  return [ping ?? fallback, setPing];
}
