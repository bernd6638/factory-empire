import { useQuery } from '@tanstack/react-query';
import { Search, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../../lib/api';
import { useGuildId } from '../../hooks/guild';
import { Avatar, Spinner } from './core';

interface Found {
  id: string;
  username: string;
  displayName: string;
  avatar: string;
  bot: boolean;
}

/** Sucht Mitglieder des Servers (Name oder ID) und meldet die Auswahl. */
export function MemberSearch({ onPick, placeholder = 'Mitglied suchen …', exclude = [] }: { onPick: (m: Found) => void; placeholder?: string; exclude?: string[] }) {
  const guildId = useGuildId();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const { data, isFetching } = useQuery({
    queryKey: ['member-search', guildId, query],
    queryFn: () => api.get<{ items: Found[] }>(`/guilds/${guildId}/members${qs({ query, limit: 8, bots: 'humans' })}`),
    enabled: open && query.length >= 2,
    staleTime: 30_000,
  });
  const items = (data?.items ?? []).filter((m) => !exclude.includes(m.id));

  return (
    <div ref={ref} className="relative">
      <div className="input flex items-center gap-2">
        <Search className="h-4 w-4 text-fg-subtle" />
        <input className="w-full bg-transparent outline-none" value={text} placeholder={placeholder} onFocus={() => setOpen(true)} onChange={(e) => (setText(e.target.value), setOpen(true))} />
        {isFetching && <Spinner className="h-4 w-4" />}
      </div>
      {open && query.length >= 2 && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-line-strong bg-panel-2 p-1 shadow-xl">
          {items.length === 0 && !isFetching && <div className="px-3 py-2 text-sm text-fg-subtle">Niemand gefunden</div>}
          {items.map((m) => (
            <button
              key={m.id}
              type="button"
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-panel-3"
              onClick={() => {
                onPick(m);
                setText('');
                setOpen(false);
              }}
            >
              <Avatar src={m.avatar} name={m.displayName} size={26} />
              <span className="min-w-0 flex-1 truncate">{m.displayName} <span className="text-fg-subtle">@{m.username}</span></span>
              <UserPlus className="h-4 w-4 text-fg-subtle" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
