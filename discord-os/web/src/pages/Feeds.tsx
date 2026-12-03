import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { AlertTriangle, Github, Pencil, Plus, Rss, Send, Settings2, Trash2, Youtube } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { cn, num, relative } from '../lib/format';
import { useCan, useGuildId, useLookup, useModuleConfig } from '../hooks/guild';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, NumberInput, PageHeader, Textarea } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ActionMenu } from '../components/ui/menu';
import { ChannelSelect } from '../components/ui/pickers';
import { ModuleToggle, SaveBar } from '../components/ui/module';
import { NO_PING, PingPicker, configPing, type Ping } from '../components/ui/ping';

type FeedType = 'youtube' | 'reddit' | 'github' | 'rss';
interface Feed { id: number; type: FeedType; source: string; feedUrl: string; title: string | null; channelId: string; template: string; pingRoleId: string | null; ping: Partial<Ping>; enabled: boolean; lastCheckedAt: string | null; lastPostAt: string | null; posts: number; errorCount: number; lastError: string | null; seen: number }

function RedditIcon({ className }: { className?: string }) {
  return <span className={cn('inline-flex items-center justify-center font-bold', className)}>r/</span>;
}

const TYPES: Record<FeedType, { label: string; icon: React.ComponentType<{ className?: string }>; color: string; placeholder: string; hint: string; template: string }> = {
  youtube: { label: 'YouTube', icon: Youtube, color: 'text-red-400', placeholder: 'youtube.com/@kanalname', hint: 'Kanal-Adresse mit @Name oder /channel/UC…', template: '🎬 **{author}** hat ein neues Video hochgeladen!\n{url}' },
  reddit: { label: 'Reddit', icon: RedditIcon, color: 'text-orange-400', placeholder: 'r/de', hint: 'Name des Subreddits', template: '📰 Neu auf {feed}: **{title}**\n{url}' },
  github: { label: 'GitHub', icon: Github, color: 'text-fg', placeholder: 'owner/repository', hint: 'Neue Releases eines Repositorys', template: '🚀 Neues Release: **{title}**\n{url}' },
  rss: { label: 'RSS / Atom', icon: Rss, color: 'text-amber-400', placeholder: 'https://example.com/feed.xml', hint: 'Jede Website mit RSS- oder Atom-Feed (News, Blogs, Podcasts)', template: '📰 **{title}**\n{url}' },
};

function Editor({ editing, onClose }: { editing: Feed | null; onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState({ type: editing?.type ?? ('youtube' as FeedType), source: editing?.source ?? '', channelId: editing?.channelId ?? (null as string | null), template: editing?.template ?? TYPES.youtube.template, ping: editing ? (editing.ping && 'everyone' in editing.ping ? (editing.ping as Ping) : configPing({ pingRoleId: editing.pingRoleId })) : { ...NO_PING } });
  const save = useMutation({
    mutationFn: () => (editing ? api.patch(`/guilds/${guildId}/feeds/${editing.id}`, { channelId: d.channelId, template: d.template, ping: d.ping, pingRoleId: null }) : api.post<Feed & { latest: { title: string }[] }>(`/guilds/${guildId}/feeds`, d)),
    onSuccess: (r) => {
      const latest = (r as { latest?: { title: string }[] }).latest;
      toast.success(editing ? 'Feed gespeichert' : `Feed hinzugefügt${latest?.[0] ? ` – neuester Eintrag: „${latest[0].title}“` : ''}. Ab jetzt wird jeder neue Beitrag gepostet.`);
      void qc.invalidateQueries({ queryKey: ['feeds'] });
      onClose();
    },
    onError: toast.error,
  });
  const t = TYPES[d.type];
  return (
    <Modal open onClose={onClose} size="lg" title={editing ? 'Feed bearbeiten' : 'Neuer Feed'} description="Der Bot prüft regelmäßig auf neue Beiträge und postet sie automatisch" footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" disabled={!d.source.trim() || !d.channelId || !d.template.trim()} loading={save.isPending} onClick={() => save.mutate()}>{editing ? 'Speichern' : 'Prüfen & hinzufügen'}</Button></>}>
      <div className="space-y-4">
        {!editing && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.keys(TYPES) as FeedType[]).map((k) => {
              const T = TYPES[k];
              return (
                <button key={k} type="button" onClick={() => setD({ ...d, type: k, template: TYPES[k].template })} className={cn('flex flex-col items-center gap-1.5 rounded-xl border px-3 py-3 text-sm transition', d.type === k ? 'border-brand-500/60 bg-brand-500/10' : 'border-line text-fg-muted hover:text-fg')}>
                  <T.icon className={cn('h-5 w-5', T.color)} />
                  {T.label}
                </button>
              );
            })}
          </div>
        )}
        <Field label="Quelle" hint={t.hint}><Input value={d.source} disabled={!!editing} placeholder={t.placeholder} onChange={(e) => setD({ ...d, source: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kanal"><ChannelSelect value={d.channelId} onChange={(v) => setD({ ...d, channelId: v })} /></Field>

        </div>
        <Field label="Wer soll gepingt werden?"><PingPicker compact value={d.ping} onChange={(ping) => setD({ ...d, ping })} /></Field>
        <Field label="Nachricht" hint="{title} {url} {author} {feed} {date}"><Textarea rows={3} maxLength={1000} value={d.template} onChange={(e) => setD({ ...d, template: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function FeedsPage() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const m = useModuleConfig('feeds');
  const [editing, setEditing] = useState<Feed | null | undefined>(undefined);
  const list = useQuery({ queryKey: ['feeds', guildId], queryFn: () => api.get<Feed[]>(`/guilds/${guildId}/feeds`) });
  useLive('feed.posted', () => void list.refetch());
  const act = useMutation({
    mutationFn: ({ f, path }: { f: Feed; path: 'test' | 'toggle' | 'delete' }) =>
      path === 'delete' ? api.del(`/guilds/${guildId}/feeds/${f.id}`) : path === 'toggle' ? api.patch(`/guilds/${guildId}/feeds/${f.id}`, { enabled: !f.enabled }) : api.post(`/guilds/${guildId}/feeds/${f.id}/test`),
    onSuccess: (_, v) => (v.path === 'test' && toast.success('Neuester Beitrag wurde gepostet'), void qc.invalidateQueries({ queryKey: ['feeds'] })),
    onError: toast.error,
  });

  return (
    <>
      <PageHeader title="Social Feed" description="Neue Videos, Beiträge und Releases automatisch in Discord posten" icon={Rss} actions={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Feed hinzufügen</Button>} />
      <div className="space-y-6">
        {m.config && <ModuleToggle name="Social Feed" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />}
        {list.isLoading ? (
          <LoadingBlock />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <Card><EmptyState icon={Rss} title="Noch keine Feeds" description="Zum Beispiel: Benachrichtigung, sobald dein Lieblings-YouTuber ein Video hochlädt." action={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Feed hinzufügen</Button>} /></Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {list.data.map((f, i) => {
              const T = TYPES[f.type];
              return (
                <motion.div key={f.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className={cn('card space-y-3 p-5', !f.enabled && 'opacity-60')}>
                  <div className="flex items-start gap-3">
                    <div className="rounded-xl bg-panel-3 p-2.5 ring-1 ring-line"><T.icon className={cn('h-5 w-5', T.color)} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate font-semibold">{f.title ?? f.source}</h3>
                        {f.enabled ? <Badge color="green" dot>Aktiv</Badge> : <Badge>Pausiert</Badge>}
                      </div>
                      <div className="truncate text-xs text-fg-muted">{T.label} · {f.source} → {lookup.channelName(f.channelId)}</div>
                    </div>
                    {isAdmin && (
                      <ActionMenu
                        items={[
                          { label: 'Bearbeiten', icon: Pencil, onClick: () => setEditing(f) },
                          { label: 'Neuesten Beitrag jetzt posten', icon: Send, onClick: () => act.mutate({ f, path: 'test' }) },
                          { label: f.enabled ? 'Pausieren' : 'Fortsetzen', icon: Rss, onClick: () => act.mutate({ f, path: 'toggle' }) },
                          { label: 'Löschen', icon: Trash2, danger: true, onClick: async () => (await confirm({ title: 'Feed löschen?', danger: true, confirmLabel: 'Löschen' })) && act.mutate({ f, path: 'delete' }) },
                        ]}
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
                    <span>{num(f.posts)} gepostet</span>
                    <span>zuletzt geprüft {f.lastCheckedAt ? relative(f.lastCheckedAt) : '—'}</span>
                    {f.lastPostAt && <span>letzter Beitrag {relative(f.lastPostAt)}</span>}
                  </div>
                  {f.lastError && f.errorCount > 0 && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{f.errorCount}× fehlgeschlagen: {f.lastError}{!f.enabled && ' – automatisch pausiert'}</div>
                  )}
                </motion.div>
              );
            })}
          </div>
        )}
        {m.config && (
          <Card>
            <CardHeader title="Abfrage" icon={Settings2} />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="Alle" hint="Wie oft jeder Feed geprüft wird"><NumberInput value={m.config.intervalMinutes} min={5} max={240} suffix="Min." onChange={(v) => m.update((c) => void (c.intervalMinutes = v))} /></Field>
              <Field label="Höchstens pro Abfrage" hint="Schutz vor Spam, wenn viele Beiträge auf einmal erscheinen"><NumberInput value={m.config.maxPerCheck} min={1} max={10} suffix="Beiträge" onChange={(v) => m.update((c) => void (c.maxPerCheck = v))} /></Field>
            </div>
          </Card>
        )}
        <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
      </div>
      {editing !== undefined && <Editor editing={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
}

