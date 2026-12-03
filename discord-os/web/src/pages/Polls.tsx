import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { BarChart2, ExternalLink, Plus, Settings2, Square, Trash2, Users, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useTick } from '../lib/tick';
import { num, relative } from '../lib/format';
import { useCan, useGuildId, useLookup, useModuleConfig } from '../hooks/guild';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, NumberInput, PageHeader, Switch, Tabs } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ActionMenu } from '../components/ui/menu';
import { ChannelSelect, MultiRoleSelect } from '../components/ui/pickers';
import { ModuleToggle, SaveBar } from '../components/ui/module';
import { PingPicker, configPing, useDefaultPing } from '../components/ui/ping';

interface Poll {
  id: number;
  channelId: string;
  question: string;
  options: { label: string; emoji?: string }[];
  maxChoices: number;
  anonymous: boolean;
  roleIds: string[];
  endsAt: string | null;
  status: 'OPEN' | 'ENDED';
  createdAt: string;
  tally: { counts: number[]; voters: number; percents: number[] };
  url: string | null;
}

const LETTERS = ['🇦', '🇧', '🇨', '🇩', '🇪', '🇫', '🇬', '🇭', '🇮', '🇯'];

function Left({ to }: { to: string }) {
  const now = useTick();
  const s = Math.max(0, (new Date(to).getTime() - now) / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return <span className="tabular-nums">{d ? `${d}T ${h}h` : h ? `${h}h ${m}m` : `${m}m ${Math.floor(s % 60)}s`}</span>;
}

function Editor({ onClose }: { onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [ping, setPing] = useDefaultPing('polls');
  const [d, setD] = useState({ channelId: null as string | null, question: '', options: [{ label: '', emoji: '' }, { label: '', emoji: '' }], maxChoices: 1, anonymous: true, roleIds: [] as string[], hours: 24 });
  const save = useMutation({
    mutationFn: () => api.post(`/guilds/${guildId}/polls`, { ...d, ping, options: d.options.filter((o) => o.label.trim()) }),
    onSuccess: () => (toast.success('Umfrage gestartet'), void qc.invalidateQueries({ queryKey: ['polls'] }), onClose()),
    onError: toast.error,
  });
  const filled = d.options.filter((o) => o.label.trim()).length;
  return (
    <Modal open onClose={onClose} size="lg" title="Neue Umfrage" description="Mit Buttons, Live-Ergebnis und optionalem Zeitlimit" footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" icon={BarChart2} disabled={!d.question.trim() || !d.channelId || filled < 2} loading={save.isPending} onClick={() => save.mutate()}>Starten</Button></>}>
      <div className="space-y-4">
        <Field label="Frage"><Input value={d.question} maxLength={300} placeholder="z. B. Welches Spiel spielen wir am Freitag?" onChange={(e) => setD({ ...d, question: e.target.value })} /></Field>
        <div>
          <div className="mb-2 text-sm font-medium">Antworten ({filled}/10)</div>
          <div className="space-y-2">
            {d.options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <Input className="w-20" value={o.emoji} placeholder={LETTERS[i]} maxLength={64} onChange={(e) => setD({ ...d, options: d.options.map((x, j) => (j === i ? { ...x, emoji: e.target.value } : x)) })} />
                <Input value={o.label} maxLength={80} placeholder={`Antwort ${i + 1}`} onChange={(e) => setD({ ...d, options: d.options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                <Button variant="ghost" icon={X} disabled={d.options.length <= 2} onClick={() => setD({ ...d, options: d.options.filter((_, j) => j !== i) })} />
              </div>
            ))}
            {d.options.length < 10 && <Button size="sm" variant="ghost" icon={Plus} onClick={() => setD({ ...d, options: [...d.options, { label: '', emoji: '' }] })}>Antwort hinzufügen</Button>}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kanal"><ChannelSelect value={d.channelId} onChange={(v) => setD({ ...d, channelId: v })} /></Field>
          <Field label="Dauer" hint="0 = läuft, bis du sie beendest"><NumberInput value={d.hours} min={0} max={1440} suffix="Std." onChange={(v) => setD({ ...d, hours: v })} /></Field>
          <Field label="Antworten pro Person"><NumberInput value={Math.min(d.maxChoices, Math.max(filled, 1))} min={1} max={Math.max(filled, 1)} onChange={(v) => setD({ ...d, maxChoices: v })} /></Field>
          <Field label="Nur für Rollen" hint="Leer = alle"><MultiRoleSelect value={d.roleIds} onChange={(v) => setD({ ...d, roleIds: v })} placeholder="Alle Mitglieder" /></Field>
          <Field label="Wer soll gepingt werden?" className="sm:col-span-2"><PingPicker compact value={ping} onChange={setPing} /></Field>
          <div className="sm:col-span-2"><Switch label="Anonym" description="Aus = Button „Wer hat was gewählt?“ wird angezeigt" checked={d.anonymous} onChange={(v) => setD({ ...d, anonymous: v })} /></div>
        </div>
      </div>
    </Modal>
  );
}

function SettingsTab() {
  const m = useModuleConfig('polls');
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Umfragen" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <Card>
        <CardHeader title="Einstellungen" description="Umfragen können hier oder in Discord mit /umfrage erstellt werden" icon={Settings2} />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Wer darf /umfrage nutzen?" hint="Zusätzlich alle mit „Nachrichten verwalten“"><MultiRoleSelect value={c.creatorRoleIds} onChange={(v) => m.update((d) => void (d.creatorRoleIds = v))} placeholder="Nur Team" /></Field>
          <Field label="Standard: bei neuen Umfragen pingen" className="sm:col-span-2"><PingPicker value={configPing(c)} onChange={(v) => m.update((d) => void ((d.ping = v), (d.pingRoleId = null)))} /></Field>
          <Field label="Farbe"><Input type="color" className="h-10 p-1" value={c.color} onChange={(e) => m.update((d) => void (d.color = e.target.value))} /></Field>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

export default function PollsPage() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const [view, setView] = useState<'polls' | 'settings'>('polls');
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['polls', guildId], queryFn: () => api.get<Poll[]>(`/guilds/${guildId}/polls`), enabled: view === 'polls' });
  useLive(['poll.vote', 'poll.updated'], () => void qc.invalidateQueries({ queryKey: ['polls'] }));
  const act = useMutation({
    mutationFn: ({ id, path }: { id: number; path: 'end' | 'delete' }) => (path === 'delete' ? api.del(`/guilds/${guildId}/polls/${id}`) : api.post(`/guilds/${guildId}/polls/${id}/end`)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['polls'] }),
    onError: toast.error,
  });

  return (
    <>
      <PageHeader title="Umfragen" description="Umfragen mit Buttons und Live-Ergebnis" icon={BarChart2} actions={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Umfrage erstellen</Button>} />
      <Tabs value={view} onChange={setView} tabs={[{ id: 'polls', label: 'Umfragen', icon: BarChart2 }, { id: 'settings', label: 'Einstellungen', icon: Settings2 }]} />
      {view === 'settings' ? (
        <SettingsTab />
      ) : list.isLoading ? (
        <LoadingBlock />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.length ? (
        <Card><EmptyState icon={BarChart2} title="Noch keine Umfragen" description="Erstelle hier eine Umfrage oder nutze /umfrage in Discord." action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Umfrage erstellen</Button>} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.data.map((p, i) => {
            const max = Math.max(0, ...p.tally.counts);
            return (
              <motion.div key={p.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className="card space-y-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      {p.status === 'OPEN' ? <Badge color="green" dot>Läuft</Badge> : <Badge>Beendet</Badge>}
                      {p.maxChoices > 1 && <Badge>bis {p.maxChoices} Antworten</Badge>}
                      {!p.anonymous && <Badge color="yellow">öffentlich</Badge>}
                    </div>
                    <h3 className="font-semibold">{p.question}</h3>
                    <div className="text-xs text-fg-muted">{lookup.channelName(p.channelId)} · {relative(p.createdAt)}</div>
                  </div>
                  <ActionMenu
                    items={[
                      { label: 'In Discord öffnen', icon: ExternalLink, onClick: () => p.url && window.open(p.url, '_blank'), hidden: !p.url },
                      { label: 'Jetzt beenden', icon: Square, onClick: () => act.mutate({ id: p.id, path: 'end' }), hidden: p.status !== 'OPEN' },
                      { label: 'Löschen', icon: Trash2, danger: true, onClick: async () => (await confirm({ title: 'Umfrage löschen?', message: 'Nur im Dashboard – die Nachricht in Discord bleibt.', danger: true, confirmLabel: 'Löschen' })) && act.mutate({ id: p.id, path: 'delete' }), hidden: !isAdmin },
                    ]}
                  />
                </div>
                <div className="space-y-2.5">
                  {p.options.map((o, idx) => (
                    <div key={idx}>
                      <div className="flex justify-between text-sm">
                        <span className={max > 0 && p.tally.counts[idx] === max ? 'font-semibold' : ''}>{o.emoji || LETTERS[idx]} {o.label}</span>
                        <span className="text-fg-muted tabular-nums">{p.tally.percents[idx]} % · {p.tally.counts[idx]}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-panel-3">
                        <motion.div initial={{ width: 0 }} animate={{ width: `${p.tally.percents[idx]}%` }} className={max > 0 && p.tally.counts[idx] === max ? 'h-full rounded-full bg-gradient-to-r from-electric-400 to-brand-500' : 'h-full rounded-full bg-brand-500/50'} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between text-xs text-fg-muted">
                  <span><Users className="mr-1 inline h-3.5 w-3.5" />{num(p.tally.voters)} Teilnehmer</span>
                  {p.status === 'OPEN' && p.endsAt && <span>endet in <Left to={p.endsAt} /></span>}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
      {creating && <Editor onClose={() => setCreating(false)} />}
    </>
  );
}
