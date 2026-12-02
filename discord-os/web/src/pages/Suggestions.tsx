import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ExternalLink, Gavel, Lightbulb, Settings2, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, qs } from '../lib/api';
import { useLive } from '../lib/live';
import { cn, num, relative } from '../lib/format';
import { useCan, useGuildId, useModuleConfig } from '../hooks/guild';
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, LoadingBlock, NumberInput, PageHeader, Pagination, Select, Switch, Tabs, Textarea } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ChannelSelect, MultiRoleSelect } from '../components/ui/pickers';
import { ModuleToggle, SaveBar } from '../components/ui/module';

type Status = 'PENDING' | 'CONSIDERED' | 'APPROVED' | 'IMPLEMENTED' | 'DENIED';
interface Person { userId: string; username: string; avatarUrl: string }
interface Suggestion {
  id: number;
  number: number;
  content: string;
  status: Status;
  up: number;
  down: number;
  response: string | null;
  createdAt: string;
  decidedAt: string | null;
  author: Person | null;
  reviewer: Person | null;
  url: string | null;
}

export const SUGGESTION_STATUS: Record<Status, { label: string; emoji: string; color: 'brand' | 'yellow' | 'green' | 'violet' | 'red' }> = {
  PENDING: { label: 'Offen', emoji: '🗳️', color: 'brand' },
  CONSIDERED: { label: 'Wird geprüft', emoji: '🔎', color: 'yellow' },
  APPROVED: { label: 'Angenommen', emoji: '✅', color: 'green' },
  IMPLEMENTED: { label: 'Umgesetzt', emoji: '🚀', color: 'violet' },
  DENIED: { label: 'Abgelehnt', emoji: '❌', color: 'red' },
};

function DecideModal({ s, onClose }: { s: Suggestion; onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<Status>(s.status === 'PENDING' ? 'APPROVED' : s.status);
  const [response, setResponse] = useState(s.response ?? '');
  const save = useMutation({
    mutationFn: () => api.post(`/guilds/${guildId}/suggestions/${s.id}/decide`, { status, response }),
    onSuccess: () => (toast.success('Status gespeichert – der Vorschlag in Discord wurde aktualisiert'), void qc.invalidateQueries({ queryKey: ['suggestions'] }), onClose()),
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={`Vorschlag #${s.number} bearbeiten`} description={s.content.slice(0, 140)} footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Speichern</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {(Object.keys(SUGGESTION_STATUS) as Status[]).map((k) => (
            <button key={k} type="button" onClick={() => setStatus(k)} className={cn('rounded-xl border px-2 py-3 text-center text-xs transition', status === k ? 'border-brand-500/60 bg-brand-500/10 text-fg' : 'border-line text-fg-muted hover:text-fg')}>
              <div className="text-lg">{SUGGESTION_STATUS[k].emoji}</div>
              {SUGGESTION_STATUS[k].label}
            </button>
          ))}
        </div>
        <Field label="Antwort an die Community" hint="Erscheint im Vorschlag und in der DM an den Autor"><Textarea rows={4} maxLength={1000} value={response} onChange={(e) => setResponse(e.target.value)} placeholder="z. B. Gute Idee, setzen wir nächste Woche um!" /></Field>
      </div>
    </Modal>
  );
}

function SettingsTab() {
  const m = useModuleConfig('suggestions');
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Vorschläge" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <Card>
        <CardHeader title="Einstellungen" description="Mitglieder nutzen /vorschlag – das Team entscheidet hier oder mit /vorschlag-status" icon={Settings2} />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Vorschlags-Kanal"><ChannelSelect value={c.channelId} onChange={(v) => m.update((d) => void (d.channelId = v))} /></Field>
          <Field label="Wer darf entscheiden?" hint="Zusätzlich alle mit „Server verwalten“"><MultiRoleSelect value={c.reviewRoleIds} onChange={(v) => m.update((d) => void (d.reviewRoleIds = v))} placeholder="Nur Admins" /></Field>
          <Field label="Wartezeit zwischen Vorschlägen"><NumberInput value={c.cooldownMinutes} min={0} max={1440} suffix="Min." onChange={(v) => m.update((d) => void (d.cooldownMinutes = v))} /></Field>
          <div className="space-y-3 pt-1">
            <Switch label="Diskussions-Thread pro Vorschlag" checked={c.threads} onChange={(v) => m.update((d) => void (d.threads = v))} />
            <Switch label="Autor per DM über Entscheidung informieren" checked={c.dmOnDecision} onChange={(v) => m.update((d) => void (d.dmOnDecision = v))} />
            <Switch label="Anonym (Autor nicht anzeigen)" checked={c.anonymous} onChange={(v) => m.update((d) => void (d.anonymous = v))} />
          </div>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

type View = 'ALL' | Status | 'settings';

export default function SuggestionsPage() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const [view, setView] = useState<View>('PENDING');
  const [sort, setSort] = useState<'new' | 'top' | 'controversial'>('new');
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<Suggestion | null>(null);
  const list = useQuery({
    queryKey: ['suggestions', guildId, view, sort, page],
    queryFn: () => api.get<{ items: Suggestion[]; total: number; limit: number; counts: Partial<Record<Status, number>> }>(`/guilds/${guildId}/suggestions${qs({ status: view, sort, page })}`),
    enabled: view !== 'settings',
  });
  useLive(['suggestion.new', 'suggestion.updated', 'suggestion.vote'], () => void qc.invalidateQueries({ queryKey: ['suggestions'] }));
  const del = useMutation({ mutationFn: (id: number) => api.del(`/guilds/${guildId}/suggestions/${id}`), onSuccess: () => (toast.success('Vorschlag gelöscht'), void qc.invalidateQueries({ queryKey: ['suggestions'] })), onError: toast.error });
  const counts = list.data?.counts ?? {};

  return (
    <>
      <PageHeader title="Vorschläge" description="Ideen der Community sammeln, abstimmen lassen und entscheiden" icon={Lightbulb} />
      <Tabs
        value={view}
        onChange={(v) => (setView(v), setPage(1))}
        tabs={[
          { id: 'PENDING', label: 'Offen', badge: counts.PENDING ? <Badge color="brand">{counts.PENDING}</Badge> : undefined },
          { id: 'CONSIDERED', label: 'In Prüfung', badge: counts.CONSIDERED ? <Badge color="yellow">{counts.CONSIDERED}</Badge> : undefined },
          { id: 'APPROVED', label: 'Angenommen' },
          { id: 'IMPLEMENTED', label: 'Umgesetzt' },
          { id: 'DENIED', label: 'Abgelehnt' },
          { id: 'ALL', label: 'Alle' },
          { id: 'settings', label: 'Einstellungen', icon: Settings2 },
        ]}
      />
      {view === 'settings' ? (
        <SettingsTab />
      ) : (
        <>
          <div className="mb-4 flex justify-end">
            <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-48">
              <option value="new">Neueste zuerst</option>
              <option value="top">Beliebteste zuerst</option>
              <option value="controversial">Umstrittenste</option>
            </Select>
          </div>
          {list.isLoading ? (
            <LoadingBlock />
          ) : list.error ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data?.items.length ? (
            <Card><EmptyState icon={Lightbulb} title="Keine Vorschläge" description="Mitglieder reichen Ideen mit /vorschlag ein. Lege unter „Einstellungen“ den Kanal fest." /></Card>
          ) : (
            <div className="space-y-3">
              {list.data.items.map((s, i) => {
                const total = s.up + s.down;
                const pct = total ? Math.round((s.up / total) * 100) : 0;
                return (
                  <motion.div key={s.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.02 }} className="card p-5">
                    <div className="flex items-start gap-4">
                      <div className="hidden w-16 shrink-0 flex-col items-center rounded-xl border border-line/70 bg-white/[0.015] py-2 sm:flex">
                        <span className="flex items-center gap-1 text-sm text-emerald-300"><ThumbsUp className="h-3.5 w-3.5" />{s.up}</span>
                        <span className="flex items-center gap-1 text-sm text-red-300"><ThumbsDown className="h-3.5 w-3.5" />{s.down}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                          <span className="font-semibold text-fg">#{s.number}</span>
                          <Badge color={SUGGESTION_STATUS[s.status].color}>{SUGGESTION_STATUS[s.status].emoji} {SUGGESTION_STATUS[s.status].label}</Badge>
                          {s.author && <span className="flex items-center gap-1.5"><Avatar src={s.author.avatarUrl} name={s.author.username} size={18} />{s.author.username}</span>}
                          <span>· {relative(s.createdAt)}</span>
                        </div>
                        <p className="text-sm whitespace-pre-wrap">{s.content}</p>
                        {total > 0 && (
                          <div className="mt-3 flex items-center gap-2">
                            <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-red-400/40"><div className="bg-emerald-400" style={{ width: `${pct}%` }} /></div>
                            <span className="text-xs text-fg-muted tabular-nums">{pct} % dafür · {num(total)} Stimmen</span>
                          </div>
                        )}
                        {s.response && <div className="mt-3 rounded-lg border-l-2 border-brand-500/60 bg-brand-500/[0.05] px-3 py-2 text-sm text-fg-muted"><b className="text-fg">Antwort{s.reviewer ? ` von ${s.reviewer.username}` : ''}:</b> {s.response}</div>}
                      </div>
                      <div className="flex shrink-0 flex-col gap-1.5">
                        <Button size="sm" variant="primary" icon={Gavel} onClick={() => setDeciding(s)}>Entscheiden</Button>
                        {s.url && <a href={s.url} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" icon={ExternalLink} className="w-full">Discord</Button></a>}
                        {isAdmin && <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => (await confirm({ title: `Vorschlag #${s.number} löschen?`, message: 'Auch die Nachricht in Discord wird entfernt.', danger: true, confirmLabel: 'Löschen' })) && del.mutate(s.id)} />}
                      </div>
                    </div>
                  </motion.div>
                );
              })}
              <Pagination page={page} total={list.data.total} limit={list.data.limit} onChange={setPage} />
            </div>
          )}
        </>
      )}
      {deciding && <DecideModal s={deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}
