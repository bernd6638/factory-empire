import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { CalendarClock, CheckCircle2, Crown, Eye, FileText, Gavel, Lock, Play, Plus, Repeat, Settings2, Sparkles, Square, Trash2, Trophy, UserMinus, Users, Vote, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useTick } from '../lib/tick';
import { cn, dateTime, num, relative } from '../lib/format';
import { useCan, useGuildId, useLookup, useModuleConfig } from '../hooks/guild';
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, NumberInput, PageHeader, Select, StatCard, Switch, Tabs, Textarea } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ActionMenu } from '../components/ui/menu';
import { ChannelSelect, MultiRoleSelect, RoleSelect } from '../components/ui/pickers';
import { MemberSearch } from '../components/ui/member';
import { ModuleToggle, SaveBar } from '../components/ui/module';
import { CHART, ChartTooltip, axisProps } from '../components/ui/chart';
import { PingPicker, configPing, useDefaultPing } from '../components/ui/ping';

type EStatus = 'NOMINATION' | 'VOTING' | 'ENDED' | 'CANCELLED';
interface Profile { userId: string; username: string; avatarUrl: string }
interface Candidate extends Profile { statement: string | null; createdAt: string }
interface Election {
  id: number;
  title: string;
  description: string | null;
  channelId: string;
  roleId: string | null;
  seats: number;
  votesPerVoter: number;
  status: EStatus;
  nominationEndsAt: string;
  votingEndsAt: string;
  voterRoleIds: string[];
  candidateRoleIds: string[];
  minMemberDays: number;
  replaceRole: boolean;
  termDays: number | null;
  termEndsAt: string | null;
  repeatDays: number | null;
  winners: string[];
  results: { userId: string; votes: number; elected: boolean }[];
  turnout: number;
  createdAt: string;
  endedAt: string | null;
  candidates: Candidate[];
  winnerProfiles: Profile[];
  timeline?: { t: string; votes: number }[];
}
interface Resolution {
  id: number;
  title: string;
  description: string | null;
  channelId: string;
  voterRoleIds: string[];
  majority: 'simple' | 'two_thirds';
  quorum: number;
  endsAt: string;
  status: 'OPEN' | 'ENDED' | 'CANCELLED';
  yes: number;
  no: number;
  abstain: number;
  passed: boolean | null;
  votesCast: number;
  outcome: { reason: string } | null;
  createdAt: string;
}

const STATUS: Record<EStatus, { label: string; color: 'blue' | 'green' | 'gray' | 'red' }> = {
  NOMINATION: { label: 'Kandidatur', color: 'blue' },
  VOTING: { label: 'Abstimmung', color: 'green' },
  ENDED: { label: 'Beendet', color: 'gray' },
  CANCELLED: { label: 'Abgebrochen', color: 'red' },
};

function left(to: string, now: number) {
  const s = Math.max(0, new Date(to).getTime() - now) / 1000;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}T ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`;
}

function Countdown({ to, prefix }: { to: string; prefix: string }) {
  const now = useTick();
  return <span className="tabular-nums">{prefix} {left(to, now)}</span>;
}

/** Drei Phasen als Fortschrittsleiste: Kandidatur → Abstimmung → Ergebnis. */
function PhaseBar({ e }: { e: Election }) {
  const now = useTick();
  const start = new Date(e.createdAt).getTime();
  const nom = new Date(e.nominationEndsAt).getTime();
  const end = new Date(e.votingEndsAt).getTime();
  const pct = (a: number, b: number) => Math.min(100, Math.max(0, ((now - a) / Math.max(b - a, 1)) * 100));
  const nomPct = e.status === 'NOMINATION' ? pct(start, nom) : 100;
  const votePct = e.status === 'VOTING' ? pct(nom, end) : e.status === 'ENDED' ? 100 : 0;
  const steps = [
    { label: 'Kandidatur', pct: nomPct, active: e.status === 'NOMINATION' },
    { label: 'Abstimmung', pct: votePct, active: e.status === 'VOTING' },
  ];
  return (
    <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 text-[11px] text-fg-subtle">
      {steps.map((s) => (
        <div key={s.label}>
          <div className={cn('mb-1', s.active && 'font-medium text-fg')}>{s.label}</div>
          <div className="h-1.5 overflow-hidden rounded-full bg-panel-3">
            <div className={cn('h-full rounded-full', s.active ? 'bg-gradient-to-r from-brand-500 to-accent-500' : 'bg-brand-500/50')} style={{ width: `${s.pct}%` }} />
          </div>
        </div>
      ))}
      <Trophy className={cn('mt-4 h-4 w-4', e.status === 'ENDED' ? 'text-amber-300' : 'text-fg-subtle')} />
    </div>
  );
}

function ResultBars({ e }: { e: Election }) {
  const max = Math.max(1, ...e.results.map((r) => r.votes));
  const lookup = new Map(e.candidates.map((c) => [c.userId, c]));
  return (
    <div className="space-y-2">
      {e.results.map((r, i) => {
        const c = lookup.get(r.userId);
        return (
          <div key={r.userId} className="flex items-center gap-3">
            <span className="w-5 text-center text-sm">{r.elected ? (['🥇', '🥈', '🥉'][i] ?? '✅') : <span className="text-fg-subtle">{i + 1}</span>}</span>
            <Avatar src={c?.avatarUrl} name={c?.username} size={26} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className={cn('truncate', r.elected && 'font-semibold')}>{c?.username ?? r.userId}</span>
                <span className="tabular-nums text-fg-muted">{num(r.votes)} {r.votes === 1 ? 'Stimme' : 'Stimmen'}{e.turnout ? ` · ${Math.round((r.votes / e.turnout) * 100)} %` : ''}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel-3">
                <motion.div initial={{ width: 0 }} animate={{ width: `${(r.votes / max) * 100}%` }} transition={{ duration: 0.6, delay: i * 0.05 }} className={cn('h-full rounded-full', r.elected ? 'bg-gradient-to-r from-amber-400 to-amber-300' : 'bg-fg-subtle/40')} />
              </div>
            </div>
          </div>
        );
      })}
      {!e.results.length && <div className="text-sm text-fg-subtle">Keine Kandidaten.</div>}
    </div>
  );
}

// ─────────────────────────── Wahl erstellen ───────────────────────────

interface Draft {
  title: string;
  description: string;
  channelId: string | null;
  roleId: string | null;
  seats: number;
  votesPerVoter: number;
  nominationHours: number;
  votingHours: number;
  voterRoleIds: string[];
  candidateRoleIds: string[];
  minMemberDays: number;
  replaceRole: boolean;
  termDays: number;
  repeatDays: number;
}

const RAD_PRESET: Partial<Draft> = {
  title: 'RAD-Wahl',
  description: 'Wer soll für die nächsten drei Monate im RAD sitzen? Kandidiere selbst oder stimme für deine Favoriten – die Abstimmung ist geheim.',
  seats: 3,
  votesPerVoter: 3,
  nominationHours: 48,
  votingHours: 48,
  replaceRole: true,
  termDays: 90,
  repeatDays: 90,
};

function blankDraft(): Draft {
  return { title: '', description: '', channelId: null, roleId: null, seats: 3, votesPerVoter: 1, nominationHours: 48, votingHours: 48, voterRoleIds: [], candidateRoleIds: [], minMemberDays: 0, replaceRole: true, termDays: 0, repeatDays: 0 };
}

function ElectionEditor({ onClose }: { onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState<Draft>(blankDraft);
  const [initial, setInitial] = useState<{ userId: string; username: string }[]>([]);
  const [ping, setPing] = useDefaultPing('elections');
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  const save = useMutation({
    mutationFn: () =>
      api.post(`/guilds/${guildId}/elections`, {
        ...d,
        description: d.description,
        votesPerVoter: Math.min(d.votesPerVoter, d.seats),
        termDays: d.termDays || null,
        repeatDays: d.repeatDays || null,
        candidates: initial.map((c) => c.userId),
        ping,
      }),
    onSuccess: () => {
      toast.success('Wahl veröffentlicht');
      void qc.invalidateQueries({ queryKey: ['elections'] });
      onClose();
    },
    onError: toast.error,
  });
  const valid = d.title.trim() && d.channelId && (d.nominationHours > 0 || initial.length > 0) && (!d.repeatDays || d.repeatDays * 24 > d.nominationHours + d.votingHours);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Neue Wahl"
      description="Geheime Abstimmung · automatische Auszählung und Rollenvergabe"
      footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" icon={Vote} disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>Wahl starten</Button></>}
    >
      <div className="space-y-5">
        <button type="button" onClick={() => setD((p) => ({ ...p, ...RAD_PRESET }))} className="flex w-full items-center gap-3 rounded-xl border border-brand-500/30 bg-brand-500/[0.07] px-4 py-3 text-left transition hover:bg-brand-500/[0.12]">
          <Sparkles className="h-5 w-5 text-brand-300" />
          <div className="flex-1">
            <div className="text-sm font-medium">Vorlage: RAD-Wahl alle 3 Monate</div>
            <div className="text-xs text-fg-muted">3 Plätze · 2 Tage Kandidatur · 2 Tage Abstimmung · 90 Tage Amtszeit · wiederholt sich automatisch</div>
          </div>
          <span className="text-xs text-brand-300">Übernehmen</span>
        </button>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Titel" className="sm:col-span-2"><Input value={d.title} maxLength={120} placeholder="z. B. RAD-Wahl Winter" onChange={(e) => set('title', e.target.value)} /></Field>
          <Field label="Beschreibung" className="sm:col-span-2"><Textarea value={d.description} maxLength={2000} rows={3} onChange={(e) => set('description', e.target.value)} /></Field>
          <Field label="Kanal" hint="z. B. #rad-abstimmung"><ChannelSelect value={d.channelId} onChange={(v) => set('channelId', v)} /></Field>
          <Field label="Wer soll gepingt werden?" hint="Beim Start und wenn die Abstimmung beginnt" className="sm:col-span-2"><PingPicker compact value={ping} onChange={setPing} /></Field>
          <Field label="Rolle für die Gewählten" hint="Wird automatisch vergeben"><RoleSelect value={d.roleId} onChange={(v) => set('roleId', v)} assignable placeholder="Keine Rolle" /></Field>
          <Field label="Plätze"><NumberInput value={d.seats} min={1} max={25} onChange={(v) => set('seats', v)} /></Field>
          <Field label="Stimmen pro Person" hint="Höchstens so viele wie Plätze"><NumberInput value={Math.min(d.votesPerVoter, d.seats)} min={1} max={d.seats} onChange={(v) => set('votesPerVoter', v)} /></Field>
          <Field label="Kandidatur-Phase" hint="0 = sofort abstimmen (Kandidaten unten eintragen)"><NumberInput value={d.nominationHours} min={0} max={720} suffix="Std." onChange={(v) => set('nominationHours', v)} /></Field>
          <Field label="Abstimmungs-Phase"><NumberInput value={d.votingHours} min={1} max={720} suffix="Std." onChange={(v) => set('votingHours', v)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Wer darf wählen?" hint="Leer = alle Mitglieder"><MultiRoleSelect value={d.voterRoleIds} onChange={(v) => set('voterRoleIds', v)} placeholder="Alle Mitglieder" /></Field>
          <Field label="Wer darf kandidieren?" hint="Leer = alle Mitglieder"><MultiRoleSelect value={d.candidateRoleIds} onChange={(v) => set('candidateRoleIds', v)} placeholder="Alle Mitglieder" /></Field>
          <Field label="Mindestens auf dem Server"><NumberInput value={d.minMemberDays} min={0} max={3650} suffix="Tage" onChange={(v) => set('minMemberDays', v)} /></Field>
          <Field label="Amtszeit" hint="0 = unbegrenzt; danach wird die Rolle entzogen"><NumberInput value={d.termDays} min={0} max={3650} suffix="Tage" onChange={(v) => set('termDays', v)} /></Field>
          <Field label="Automatisch wiederholen" hint="0 = einmalig; z. B. 90 für jedes Quartal"><NumberInput value={d.repeatDays} min={0} max={3650} suffix="Tage" onChange={(v) => set('repeatDays', v)} /></Field>
          <div className="flex items-end pb-1"><Switch label="Bisherige Rolleninhaber ersetzen" description="Wer nicht gewählt wird, verliert die Rolle" checked={d.replaceRole} onChange={(v) => set('replaceRole', v)} /></div>
        </div>
        <Field label="Kandidaten direkt eintragen" hint="Optional – z. B. die bisherigen RAD-Mitglieder">
          <MemberSearch exclude={initial.map((c) => c.userId)} onPick={(m) => setInitial((p) => [...p, { userId: m.id, username: m.displayName }].slice(0, 25))} />
          {initial.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {initial.map((c) => (
                <button key={c.userId} type="button" onClick={() => setInitial((p) => p.filter((x) => x.userId !== c.userId))}><Badge color="blue">{c.username} ✕</Badge></button>
              ))}
            </div>
          )}
        </Field>
        {d.repeatDays > 0 && d.repeatDays * 24 <= d.nominationHours + d.votingHours && <div className="text-sm text-red-300">Der Wiederholungsabstand muss länger als die Wahl selbst sein.</div>}
      </div>
    </Modal>
  );
}

// ─────────────────────────── Details ───────────────────────────

function ElectionDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const { data: e, isLoading, refetch } = useQuery({ queryKey: ['elections', 'detail', guildId, id], queryFn: () => api.get<Election>(`/guilds/${guildId}/elections/${id}`) });
  useLive(['election.updated', 'election.vote'], (ev) => ev.data?.id === id && void refetch());
  const mutate = useMutation({
    mutationFn: (p: { method: 'post' | 'del'; path: string; body?: unknown }) => (p.method === 'del' ? api.del(`/guilds/${guildId}/elections/${id}/${p.path}`) : api.post(`/guilds/${guildId}/elections/${id}/${p.path}`, p.body)),
    onSuccess: () => {
      void refetch();
      void qc.invalidateQueries({ queryKey: ['elections', 'list'] });
    },
    onError: toast.error,
  });

  return (
    <Modal open onClose={onClose} size="lg" title={e ? `🗳️ ${e.title}` : 'Wahl'} description={e ? `#${e.id} · ${STATUS[e.status].label} · ${lookup.channelName(e.channelId)}` : undefined}>
      {isLoading || !e ? (
        <LoadingBlock compact />
      ) : (
        <div className="space-y-5">
          <PhaseBar e={e} />
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            {[
              ['Plätze', `${e.seats}${e.roleId ? ` · ${lookup.roleName(e.roleId)}` : ''}`],
              ['Stimmzettel', num(e.turnout)],
              [e.status === 'NOMINATION' ? 'Kandidatur bis' : e.status === 'VOTING' ? 'Abstimmung bis' : 'Beendet', dateTime(e.status === 'NOMINATION' ? e.nominationEndsAt : e.status === 'VOTING' ? e.votingEndsAt : e.endedAt)],
              ['Amtszeit', e.termDays ? `${e.termDays} Tage${e.termEndsAt ? ` (bis ${dateTime(e.termEndsAt)})` : ''}` : 'unbegrenzt'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line/70 bg-white/[0.015] px-3 py-2">
                <div className="text-xs text-fg-subtle">{k}</div>
                <div className="truncate font-medium">{v}</div>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-4 py-2.5 text-xs text-emerald-200">
            <Lock className="h-4 w-4 shrink-0" />Geheime Wahl: Gespeichert wird pro Stimme nur ein anonymer Schlüssel. Auch Admins sehen nicht, wer wen gewählt hat – nur die Summen.
          </div>

          {e.status === 'ENDED' ? (
            <div>
              <h4 className="mb-3 text-sm font-semibold">Ergebnis</h4>
              <ResultBars e={e} />
            </div>
          ) : (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h4 className="text-sm font-semibold">Kandidaten ({e.candidates.length})</h4>
                {e.status === 'VOTING' && <span className="text-xs text-fg-subtle">Zwischenstände sind bis zum Ende geheim</span>}
              </div>
              {isAdmin && e.status === 'NOMINATION' && (
                <div className="mb-3"><MemberSearch placeholder="Kandidat hinzufügen …" exclude={e.candidates.map((c) => c.userId)} onPick={(m) => mutate.mutate({ method: 'post', path: 'candidates', body: { userId: m.id } })} /></div>
              )}
              <div className="space-y-2">
                {e.candidates.map((c) => (
                  <div key={c.userId} className="flex items-start gap-3 rounded-xl border border-line/70 bg-white/[0.015] px-3 py-2.5">
                    <Avatar src={c.avatarUrl} name={c.username} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{c.username}</div>
                      <div className="text-xs text-fg-muted">{c.statement || <span className="text-fg-subtle">Keine Vorstellung</span>}</div>
                    </div>
                    {isAdmin && e.status === 'NOMINATION' && <Button size="sm" variant="ghost" icon={UserMinus} onClick={() => mutate.mutate({ method: 'del', path: `candidates/${c.userId}` })} />}
                  </div>
                ))}
                {!e.candidates.length && <div className="text-sm text-fg-subtle">Noch keine Kandidaten. Mitglieder melden sich über den Button in Discord.</div>}
              </div>
            </div>
          )}

          {(e.timeline?.length ?? 0) > 0 && (
            <div>
              <h4 className="mb-2 text-sm font-semibold">Stimmabgaben pro Stunde</h4>
              <div className="h-40">
                <ResponsiveContainer>
                  <BarChart data={e.timeline}>
                    <CartesianGrid stroke={CHART.grid} vertical={false} />
                    <XAxis dataKey="t" {...axisProps} tickFormatter={(v) => new Date(v).toLocaleString('de-DE', { day: '2-digit', hour: '2-digit' })} />
                    <YAxis {...axisProps} allowDecimals={false} width={30} />
                    <Tooltip content={<ChartTooltip labelFormatter={(v: string) => dateTime(v)} />} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                    <Bar dataKey="votes" name="Stimmzettel" fill={CHART.brand} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function ElectionCard({ e, index, onOpen }: { e: Election; index: number; onOpen: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const act = useMutation({
    mutationFn: (path: string) => (path === 'delete' ? api.del(`/guilds/${guildId}/elections/${e.id}`) : api.post(`/guilds/${guildId}/elections/${e.id}/${path}`)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['elections'] }),
    onError: toast.error,
  });
  const running = e.status === 'NOMINATION' || e.status === 'VOTING';
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04 }} className="card card-hover cursor-pointer space-y-4 p-5" onClick={onOpen}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge color={STATUS[e.status].color} dot={running}>{STATUS[e.status].label}</Badge>
            {e.repeatDays && <Badge color="violet"><Repeat className="h-3 w-3" />alle {e.repeatDays} Tage</Badge>}
          </div>
          <h3 className="truncate text-lg font-semibold">{e.title}</h3>
          <div className="text-xs text-fg-muted">{lookup.channelName(e.channelId)} · {e.seats} {e.seats === 1 ? 'Platz' : 'Plätze'}{e.roleId ? ` · ${lookup.roleName(e.roleId)}` : ''}</div>
        </div>
        {isAdmin && (
          <div onClick={(ev) => ev.stopPropagation()}>
            <ActionMenu
              items={[
                { label: 'Details', icon: Eye, onClick: onOpen },
                { label: 'Abstimmung jetzt starten', icon: Play, onClick: () => act.mutate('start-voting'), hidden: e.status !== 'NOMINATION' },
                { label: 'Jetzt auszählen', icon: Square, onClick: async () => (await confirm({ title: 'Wahl jetzt beenden?', message: 'Die Stimmen werden sofort ausgezählt und die Rolle vergeben.', confirmLabel: 'Auszählen' })) && act.mutate('end'), hidden: e.status !== 'VOTING' },
                { label: 'Abbrechen', icon: XCircle, danger: true, onClick: async () => (await confirm({ title: 'Wahl abbrechen?', message: 'Es gibt kein Ergebnis und keine Wiederholung.', danger: true, confirmLabel: 'Abbrechen' })) && act.mutate('cancel'), hidden: !running },
                { label: 'Löschen', icon: Trash2, danger: true, onClick: async () => (await confirm({ title: 'Wahl löschen?', message: 'Ergebnis und Stimmen werden entfernt.', danger: true, confirmLabel: 'Löschen' })) && act.mutate('delete'), hidden: running },
              ]}
            />
          </div>
        )}
      </div>
      {running && <PhaseBar e={e} />}
      <div className="flex items-center justify-between gap-3 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex -space-x-2">
            {(e.status === 'ENDED' ? e.winnerProfiles : e.candidates).slice(0, 6).map((c) => <Avatar key={c.userId} src={c.avatarUrl} name={c.username} size={26} className="ring-2 ring-panel" />)}
          </div>
          <span className="truncate text-fg-muted">
            {e.status === 'ENDED' ? (e.winnerProfiles.length ? `Gewählt: ${e.winnerProfiles.map((w) => w.username).join(', ')}` : 'Kein Ergebnis') : `${e.candidates.length} Kandidaten`}
          </span>
        </div>
        <span className="shrink-0 text-xs text-fg-subtle">
          {e.status === 'NOMINATION' && <Countdown to={e.nominationEndsAt} prefix="Kandidatur noch" />}
          {e.status === 'VOTING' && <><Users className="mr-1 inline h-3.5 w-3.5" />{num(e.turnout)} · <Countdown to={e.votingEndsAt} prefix="noch" /></>}
          {e.status === 'ENDED' && `${num(e.turnout)} Stimmzettel · ${relative(e.endedAt)}`}
        </span>
      </div>
    </motion.div>
  );
}

// ─────────────────────────── Beschlüsse ───────────────────────────

function ResolutionEditor({ onClose }: { onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState({ title: '', description: '', channelId: null as string | null, voterRoleIds: [] as string[], majority: 'simple' as 'simple' | 'two_thirds', quorum: 0, hours: 24 });
  const [ping, setPing] = useDefaultPing('elections');
  const save = useMutation({
    mutationFn: () => api.post(`/guilds/${guildId}/resolutions`, { ...d, ping }),
    onSuccess: () => {
      toast.success('Beschluss zur Abstimmung gestellt');
      void qc.invalidateQueries({ queryKey: ['resolutions'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title="Neuer Beschluss" description="Ja / Nein / Enthaltung – geheim, mit optionalem Quorum" footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" icon={Gavel} disabled={!d.title.trim() || !d.channelId} loading={save.isPending} onClick={() => save.mutate()}>Abstimmung starten</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Worüber wird abgestimmt?" className="sm:col-span-2"><Input value={d.title} maxLength={200} placeholder="z. B. Neuer Kanal für Gaming-Clips" onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
        <Field label="Details" className="sm:col-span-2"><Textarea value={d.description} maxLength={2000} rows={3} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
        <Field label="Kanal"><ChannelSelect value={d.channelId} onChange={(v) => setD({ ...d, channelId: v })} /></Field>
        <Field label="Wer soll gepingt werden?" className="sm:col-span-2"><PingPicker compact value={ping} onChange={setPing} /></Field>
        <Field label="Stimmberechtigt" hint="z. B. nur die RAD-Rolle"><MultiRoleSelect value={d.voterRoleIds} onChange={(v) => setD({ ...d, voterRoleIds: v })} placeholder="Alle Mitglieder" /></Field>
        <Field label="Mehrheit">
          <Select value={d.majority} onChange={(e) => setD({ ...d, majority: e.target.value as 'simple' })}>
            <option value="simple">Einfache Mehrheit (mehr Ja als Nein)</option>
            <option value="two_thirds">Zwei-Drittel-Mehrheit</option>
          </Select>
        </Field>
        <Field label="Quorum" hint="Mindestanzahl Stimmen, 0 = keins"><NumberInput value={d.quorum} min={0} max={100000} onChange={(v) => setD({ ...d, quorum: v })} /></Field>
        <Field label="Dauer"><NumberInput value={d.hours} min={1} max={720} suffix="Std." onChange={(v) => setD({ ...d, hours: v })} /></Field>
      </div>
    </Modal>
  );
}

function ResolutionsTab({ onCreate }: { onCreate: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const list = useQuery({ queryKey: ['resolutions', guildId], queryFn: () => api.get<Resolution[]>(`/guilds/${guildId}/resolutions`) });
  useLive(['resolution.updated', 'resolution.vote'], () => void list.refetch());
  const act = useMutation({
    mutationFn: ({ id, path }: { id: number; path: string }) => (path === 'delete' ? api.del(`/guilds/${guildId}/resolutions/${id}`) : api.post(`/guilds/${guildId}/resolutions/${id}/${path}`)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['resolutions'] }),
    onError: toast.error,
  });
  if (list.isLoading) return <LoadingBlock compact />;
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data?.length) return <Card><EmptyState icon={Gavel} title="Noch keine Beschlüsse" description="Lass den RAD (oder alle) geheim über Vorschläge abstimmen – mit Mehrheit und Quorum." action={isAdmin && <Button variant="primary" icon={Plus} onClick={onCreate}>Beschluss erstellen</Button>} /></Card>;
  return (
    <div className="space-y-3">
      {list.data.map((r, i) => {
        const sum = r.yes + r.no + r.abstain;
        return (
          <motion.div key={r.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className="card p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  {r.status === 'OPEN' && <Badge color="green" dot>Abstimmung läuft</Badge>}
                  {r.status === 'ENDED' && (r.passed ? <Badge color="green">✅ Angenommen</Badge> : <Badge color="red">❌ Abgelehnt</Badge>)}
                  {r.status === 'CANCELLED' && <Badge>Zurückgezogen</Badge>}
                  <Badge>{r.majority === 'two_thirds' ? '⅔-Mehrheit' : 'Einfache Mehrheit'}</Badge>
                  {r.quorum > 0 && <Badge>Quorum {r.quorum}</Badge>}
                </div>
                <h3 className="font-semibold">{r.title}</h3>
                <div className="text-xs text-fg-muted">{lookup.channelName(r.channelId)} · {r.voterRoleIds.length ? r.voterRoleIds.map((x) => lookup.roleName(x)).join(', ') : 'alle Mitglieder'} · erstellt {relative(r.createdAt)}</div>
              </div>
              {isAdmin && (
                <ActionMenu
                  items={[
                    { label: 'Jetzt auszählen', icon: Square, onClick: () => act.mutate({ id: r.id, path: 'end' }), hidden: r.status !== 'OPEN' },
                    { label: 'Zurückziehen', icon: XCircle, danger: true, onClick: async () => (await confirm({ title: 'Beschluss zurückziehen?', danger: true, confirmLabel: 'Zurückziehen' })) && act.mutate({ id: r.id, path: 'cancel' }), hidden: r.status !== 'OPEN' },
                    { label: 'Löschen', icon: Trash2, danger: true, onClick: async () => (await confirm({ title: 'Beschluss löschen?', danger: true, confirmLabel: 'Löschen' })) && act.mutate({ id: r.id, path: 'delete' }), hidden: r.status === 'OPEN' },
                  ]}
                />
              )}
            </div>
            {r.status === 'OPEN' ? (
              <div className="mt-3 flex items-center gap-4 text-sm text-fg-muted">
                <span><Users className="mr-1 inline h-4 w-4" />{num(r.votesCast)} abgestimmt{r.quorum ? ` / ${r.quorum} nötig` : ''}</span>
                <span><CalendarClock className="mr-1 inline h-4 w-4" /><Countdown to={r.endsAt} prefix="endet in" /></span>
              </div>
            ) : r.status === 'ENDED' ? (
              <div className="mt-4 space-y-1.5">
                <div className="flex h-2.5 overflow-hidden rounded-full bg-panel-3">
                  <div className="bg-emerald-400" style={{ width: `${sum ? (r.yes / sum) * 100 : 0}%` }} />
                  <div className="bg-red-400" style={{ width: `${sum ? (r.no / sum) * 100 : 0}%` }} />
                  <div className="bg-fg-subtle/50" style={{ width: `${sum ? (r.abstain / sum) * 100 : 0}%` }} />
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-fg-muted">
                  <span>👍 Ja <b className="text-fg">{r.yes}</b></span>
                  <span>👎 Nein <b className="text-fg">{r.no}</b></span>
                  <span>🤷 Enthaltung <b className="text-fg">{r.abstain}</b></span>
                  {r.outcome && <span className="text-fg-subtle">· {r.outcome.reason}</span>}
                </div>
              </div>
            ) : null}
          </motion.div>
        );
      })}
    </div>
  );
}

function SettingsTab() {
  const m = useModuleConfig('elections');
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Wahlen & Beschlüsse" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <Card>
        <CardHeader title="Allgemein" icon={Settings2} />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Standard: bei neuen Wahlen und Beschlüssen pingen" className="sm:col-span-2"><PingPicker value={configPing(c)} onChange={(v) => m.update((d) => void ((d.ping = v), (d.pingRoleId = null)))} /></Field>
          <Field label="Ergebnis-Archiv" hint="Zusätzlicher Kanal für alle Wahlergebnisse"><ChannelSelect value={c.archiveChannelId} onChange={(v) => m.update((d) => void (d.archiveChannelId = v))} placeholder="Kein Archiv" /></Field>
          <Field label="Farbe"><Input type="color" className="h-10 p-1" value={c.color} onChange={(e) => m.update((d) => void (d.color = e.target.value))} /></Field>
          <div className="space-y-3 pt-1">
            <Switch label="Beteiligung live anzeigen" description="Anzahl abgegebener Stimmzettel (nicht das Ergebnis)" checked={c.showTurnout} onChange={(v) => m.update((d) => void (d.showTurnout = v))} />
            <Switch label="Gewählte per DM benachrichtigen" checked={c.dmWinners} onChange={(v) => m.update((d) => void (d.dmWinners = v))} />
          </div>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

type View = 'elections' | 'resolutions' | 'settings';

export default function ElectionsPage() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const isAdmin = useCan('ADMIN');
  const [view, setView] = useState<View>('elections');
  const [creating, setCreating] = useState<'election' | 'resolution' | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const list = useQuery({ queryKey: ['elections', 'list', guildId], queryFn: () => api.get<Election[]>(`/guilds/${guildId}/elections`) });
  const resolutions = useQuery({ queryKey: ['resolutions', guildId], queryFn: () => api.get<Resolution[]>(`/guilds/${guildId}/resolutions`) });
  useLive(['election.updated', 'election.vote'], () => void qc.invalidateQueries({ queryKey: ['elections', 'list'] }));

  const items = list.data ?? [];
  const running = items.filter((e) => e.status === 'NOMINATION' || e.status === 'VOTING');
  const current = items.find((e) => e.status === 'ENDED' && e.winnerProfiles.length);

  return (
    <>
      <PageHeader
        title="RAD & Wahlen"
        description="Geheime Wahlen mit Kandidatur und Amtszeiten, dazu Beschlüsse mit Mehrheit und Quorum"
        icon={Vote}
        actions={isAdmin && (
          <div className="flex gap-2">
            <Button icon={Gavel} onClick={() => setCreating('resolution')}>Beschluss</Button>
            <Button variant="primary" icon={Plus} onClick={() => setCreating('election')}>Wahl starten</Button>
          </div>
        )}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Laufende Wahlen" value={num(running.length)} icon={Vote} accent="violet" live={running.length > 0} hint={running[0] ? running[0].title : 'Keine aktive Wahl'} />
        <StatCard label="Offene Beschlüsse" value={num(resolutions.data?.filter((r) => r.status === 'OPEN').length ?? 0)} icon={Gavel} delay={0.04} />
        <StatCard label="Aktuell gewählt" value={num(current?.winnerProfiles.length ?? 0)} icon={Crown} accent="yellow" delay={0.08} hint={current ? current.winnerProfiles.map((w) => w.username).join(', ') : 'Noch keine Wahl beendet'} />
        <StatCard label="Wahlen gesamt" value={num(items.length)} icon={FileText} accent="blue" delay={0.12} hint={items[0]?.repeatDays ? `Nächste Runde automatisch (alle ${items[0].repeatDays} Tage)` : undefined} />
      </div>
      <Tabs value={view} onChange={setView} tabs={[{ id: 'elections', label: 'Wahlen', icon: Vote }, { id: 'resolutions', label: 'Beschlüsse', icon: Gavel }, { id: 'settings', label: 'Einstellungen', icon: Settings2 }]} />
      {view === 'settings' ? (
        <SettingsTab />
      ) : view === 'resolutions' ? (
        <ResolutionsTab onCreate={() => setCreating('resolution')} />
      ) : list.isLoading ? (
        <LoadingBlock />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState icon={Vote} title="Noch keine Wahl" description="Starte die erste RAD-Wahl: Mitglieder kandidieren per Button, stimmen geheim ab und die Gewählten bekommen automatisch ihre Rolle." action={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setCreating('election')}>Wahl starten</Button>} />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((e, i) => <ElectionCard key={e.id} e={e} index={i} onOpen={() => setOpenId(e.id)} />)}
        </div>
      )}
      {creating === 'election' && <ElectionEditor onClose={() => setCreating(null)} />}
      {creating === 'resolution' && <ResolutionEditor onClose={() => setCreating(null)} />}
      {openId !== null && <ElectionDetail id={openId} onClose={() => setOpenId(null)} />}
      {current && view === 'elections' && (
        <div className="mt-6 flex items-center gap-2 text-xs text-fg-subtle"><CheckCircle2 className="h-3.5 w-3.5" />Ergebnisse werden automatisch in Discord verkündet und die Rolle vergeben.</div>
      )}
    </>
  );
}
