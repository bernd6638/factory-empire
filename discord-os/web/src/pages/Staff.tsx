import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Briefcase, CalendarClock, Check, ClipboardList, Clock, FileText, LayoutDashboard, Pencil, Plus, Power, Send, Settings2, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useTick } from '../lib/tick';
import { cn, dateTime, relative } from '../lib/format';
import { useCan, useGuildId, useLookup, useModuleConfig } from '../hooks/guild';
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, Input, LoadingBlock, NumberInput, PageHeader, Select, StatCard, Switch, Tabs, Textarea } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ActionMenu } from '../components/ui/menu';
import { ChannelSelect, MultiRoleSelect, RoleSelect } from '../components/ui/pickers';
import { MemberSearch } from '../components/ui/member';
import { ModuleToggle, SaveBar } from '../components/ui/module';

interface Person { userId: string; username: string; avatarUrl: string }

function fmtMin(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h} h ${min % 60} min` : `${min} min`;
}

function Since({ from }: { from: string }) {
  const now = useTick();
  return <span className="tabular-nums">{fmtMin(Math.max(0, Math.floor((now - new Date(from).getTime()) / 60_000)))}</span>;
}

// ─────────────────────────── Übersicht ───────────────────────────

interface Overview { pendingApplications: number; openTasks: number; onDuty: (Person & { startedAt: string })[]; hours: (Person & { monthMinutes: number; weekMinutes: number; shifts: number })[] }

function OverviewTab() {
  const guildId = useGuildId();
  const toast = useToast();
  const isAdmin = useCan('ADMIN');
  const data = useQuery({ queryKey: ['staff', 'overview', guildId], queryFn: () => api.get<Overview>(`/guilds/${guildId}/staff/overview`) });
  useLive(['staff.shift', 'staff.application', 'staff.task'], () => void data.refetch());
  const end = useMutation({ mutationFn: (userId: string) => api.post(`/guilds/${guildId}/staff/shifts/${userId}/end`), onSuccess: () => (toast.success('Schicht beendet'), void data.refetch()), onError: toast.error });
  if (data.isLoading) return <LoadingBlock compact />;
  const d = data.data;
  const max = Math.max(1, ...(d?.hours ?? []).map((h) => h.monthMinutes));
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Gerade im Dienst" value={String(d?.onDuty.length ?? 0)} icon={Power} accent="green" live={!!d?.onDuty.length} />
        <StatCard label="Offene Bewerbungen" value={String(d?.pendingApplications ?? 0)} icon={FileText} accent="yellow" delay={0.04} />
        <StatCard label="Offene Aufgaben" value={String(d?.openTasks ?? 0)} icon={ClipboardList} accent="blue" delay={0.08} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Im Dienst" description="Team-Mitglieder starten Schichten mit /schicht start" icon={Power} />
          <div className="divide-y divide-line/60">
            {(d?.onDuty ?? []).map((s) => (
              <div key={s.userId} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span className="h-2 w-2 animate-pulse-soft rounded-full bg-emerald-400" />
                <Avatar src={s.avatarUrl} name={s.username} size={28} />
                <span className="flex-1">{s.username}</span>
                <span className="text-xs text-fg-muted">seit <Since from={s.startedAt} /></span>
                {isAdmin && <Button size="sm" variant="ghost" onClick={() => end.mutate(s.userId)}>Beenden</Button>}
              </div>
            ))}
            {!d?.onDuty.length && <div className="px-5 py-8 text-center text-sm text-fg-subtle">Gerade ist niemand im Dienst.</div>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Dienstzeiten" description="Letzte 30 Tage (in Klammern: 7 Tage)" icon={Clock} />
          <div className="space-y-3 p-5">
            {(d?.hours ?? []).map((h) => (
              <div key={h.userId} className="flex items-center gap-3 text-sm">
                <Avatar src={h.avatarUrl} name={h.username} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-2"><span className="truncate">{h.username}</span><span className="text-fg-muted tabular-nums">{fmtMin(h.monthMinutes)} <span className="text-fg-subtle">({fmtMin(h.weekMinutes)})</span></span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel-3"><div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-accent-500" style={{ width: `${(h.monthMinutes / max) * 100}%` }} /></div>
                </div>
              </div>
            ))}
            {!d?.hours.length && <div className="py-6 text-center text-sm text-fg-subtle">Noch keine Schichten erfasst.</div>}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ─────────────────────────── Bewerbungen ───────────────────────────

interface Application { id: number; status: 'PENDING' | 'ACCEPTED' | 'DENIED'; answers: { question: string; answer: string }[]; reason: string | null; createdAt: string; decidedAt: string | null; form: { name: string }; user: Person | null; reviewer: Person | null }

function ApplicationsTab() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<'PENDING' | 'ACCEPTED' | 'DENIED' | 'ALL'>('PENDING');
  const [open, setOpen] = useState<Application | null>(null);
  const [reason, setReason] = useState('');
  const list = useQuery({ queryKey: ['staff', 'applications', guildId, status], queryFn: () => api.get<Application[]>(`/guilds/${guildId}/staff/applications?status=${status}`) });
  useLive('staff.application', () => void qc.invalidateQueries({ queryKey: ['staff'] }));
  const decide = useMutation({
    mutationFn: ({ id, accept }: { id: number; accept: boolean }) => api.post<{ notes?: string[] }>(`/guilds/${guildId}/staff/applications/${id}/decide`, { accept, reason: reason || null }),
    onSuccess: (r, v) => {
      toast.success(v.accept ? 'Bewerbung angenommen' : 'Bewerbung abgelehnt');
      if (r.notes?.length) toast.error(r.notes.join(' '));
      setOpen(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
    onError: toast.error,
  });
  const badge = { PENDING: <Badge color="yellow">Offen</Badge>, ACCEPTED: <Badge color="green">Angenommen</Badge>, DENIED: <Badge color="red">Abgelehnt</Badge> };
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="PENDING">Offen</option>
          <option value="ACCEPTED">Angenommen</option>
          <option value="DENIED">Abgelehnt</option>
          <option value="ALL">Alle</option>
        </Select>
      </div>
      {list.isLoading ? (
        <LoadingBlock compact />
      ) : !list.data?.length ? (
        <Card><EmptyState icon={FileText} title="Keine Bewerbungen" description="Lege unter „Formulare“ ein Bewerbungsformular an – der Bot postet ein Panel mit Button." /></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {list.data.map((a) => (
            <button key={a.id} type="button" onClick={() => setOpen(a)} className="card card-hover flex items-center gap-3 p-4 text-left">
              <Avatar src={a.user?.avatarUrl} name={a.user?.username} size={36} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="truncate font-medium">{a.user?.username}</span>{badge[a.status]}</div>
                <div className="text-xs text-fg-muted">{a.form.name} · {relative(a.createdAt)}</div>
              </div>
            </button>
          ))}
        </div>
      )}
      {open && (
        <Modal
          open
          onClose={() => setOpen(null)}
          size="lg"
          title={`Bewerbung #${open.id} – ${open.user?.username}`}
          description={`${open.form.name} · ${dateTime(open.createdAt)}`}
          footer={open.status === 'PENDING' ? <><Button variant="danger" icon={X} loading={decide.isPending} onClick={() => decide.mutate({ id: open.id, accept: false })}>Ablehnen</Button><Button variant="primary" icon={Check} loading={decide.isPending} onClick={() => decide.mutate({ id: open.id, accept: true })}>Annehmen</Button></> : undefined}
        >
          <div className="space-y-4">
            {open.answers.map((x, i) => (
              <div key={i}>
                <div className="text-xs font-medium tracking-wide text-fg-subtle uppercase">{x.question}</div>
                <div className="mt-1 text-sm whitespace-pre-wrap">{x.answer || '—'}</div>
              </div>
            ))}
            {open.status === 'PENDING' ? (
              <Field label="Begründung / Nachricht (optional)" hint="Wird per DM gesendet"><Textarea rows={2} maxLength={900} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            ) : (
              <div className="rounded-lg border border-line/70 px-3 py-2 text-sm">{open.status === 'ACCEPTED' ? '✅ Angenommen' : '❌ Abgelehnt'} von {open.reviewer?.username} · {relative(open.decidedAt)}{open.reason ? ` – ${open.reason}` : ''}</div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─────────────────────────── Formulare ───────────────────────────

interface Question { label: string; placeholder: string; long: boolean; required: boolean }
interface Form { id: number; name: string; description: string | null; questions: Question[]; panelChannelId: string | null; reviewChannelId: string | null; acceptRoleIds: string[]; open: boolean; cooldownDays: number; messageId: string | null; total: number; pending: number }
type FormDraft = Omit<Form, 'id' | 'messageId' | 'total' | 'pending' | 'description'> & { description: string };

const FORM_PRESET: FormDraft = {
  name: 'Team-Bewerbung',
  description: 'Du willst unser Team unterstützen? Beantworte ein paar kurze Fragen.',
  questions: [
    { label: 'Wie alt bist du?', placeholder: '', long: false, required: true },
    { label: 'Warum möchtest du ins Team?', placeholder: '', long: true, required: true },
    { label: 'Welche Erfahrung hast du?', placeholder: 'z. B. Moderation auf anderen Servern', long: true, required: false },
    { label: 'Wie viel Zeit hast du pro Woche?', placeholder: '', long: false, required: true },
  ],
  panelChannelId: null,
  reviewChannelId: null,
  acceptRoleIds: [],
  open: true,
  cooldownDays: 14,
};

function FormEditor({ editing, onClose }: { editing: Form | null; onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState<FormDraft>(() => (editing ? { ...editing, description: editing.description ?? '' } : structuredClone(FORM_PRESET)));
  const save = useMutation({
    mutationFn: () => (editing ? api.put<{ warning?: string }>(`/guilds/${guildId}/staff/forms/${editing.id}`, d) : api.post<{ warning?: string }>(`/guilds/${guildId}/staff/forms`, d)),
    onSuccess: (r) => {
      if (r.warning) toast.error(`Gespeichert, aber das Panel konnte nicht gesendet werden: ${r.warning}`);
      else toast.success('Formular gespeichert');
      void qc.invalidateQueries({ queryKey: ['staff', 'forms'] });
      onClose();
    },
    onError: toast.error,
  });
  const setQ = (i: number, patch: Partial<Question>) => setD({ ...d, questions: d.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  return (
    <Modal open onClose={onClose} size="lg" title={editing ? 'Formular bearbeiten' : 'Neues Bewerbungsformular'} description="Discord erlaubt bis zu 5 Fragen pro Formular" footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" disabled={!d.name.trim() || !d.questions.length || d.questions.some((q) => !q.label.trim())} loading={save.isPending} onClick={() => save.mutate()}>Speichern</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" hint="max. 45 Zeichen"><Input value={d.name} maxLength={45} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <Field label="Wartezeit für erneute Bewerbung"><NumberInput value={d.cooldownDays} min={0} max={365} suffix="Tage" onChange={(v) => setD({ ...d, cooldownDays: v })} /></Field>
          <Field label="Beschreibung" className="sm:col-span-2"><Textarea rows={2} maxLength={1500} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
          <Field label="Panel-Kanal" hint="Hier erscheint der „Jetzt bewerben“-Button"><ChannelSelect value={d.panelChannelId} onChange={(v) => setD({ ...d, panelChannelId: v })} /></Field>
          <Field label="Kanal für eingehende Bewerbungen" hint="Mit Annehmen/Ablehnen-Buttons, nur fürs Team sichtbar machen"><ChannelSelect value={d.reviewChannelId} onChange={(v) => setD({ ...d, reviewChannelId: v })} /></Field>
          <Field label="Rollen bei Annahme"><MultiRoleSelect assignable value={d.acceptRoleIds} onChange={(v) => setD({ ...d, acceptRoleIds: v })} placeholder="Keine" /></Field>
          <div className="flex items-end pb-1"><Switch label="Bewerbungen offen" checked={d.open} onChange={(v) => setD({ ...d, open: v })} /></div>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium">Fragen ({d.questions.length}/5)</div>
          <div className="space-y-2">
            {d.questions.map((q, i) => (
              <div key={i} className="space-y-2 rounded-xl border border-line/70 p-3">
                <div className="flex gap-2">
                  <Input value={q.label} maxLength={45} placeholder="Frage (max. 45 Zeichen)" onChange={(e) => setQ(i, { label: e.target.value })} />
                  <Button variant="ghost" icon={Trash2} onClick={() => setD({ ...d, questions: d.questions.filter((_, j) => j !== i) })} />
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <Input className="max-w-xs" value={q.placeholder} maxLength={100} placeholder="Platzhalter (optional)" onChange={(e) => setQ(i, { placeholder: e.target.value })} />
                  <Switch label="Langer Text" checked={q.long} onChange={(v) => setQ(i, { long: v })} />
                  <Switch label="Pflicht" checked={q.required} onChange={(v) => setQ(i, { required: v })} />
                </div>
              </div>
            ))}
            {d.questions.length < 5 && <Button size="sm" variant="ghost" icon={Plus} onClick={() => setD({ ...d, questions: [...d.questions, { label: '', placeholder: '', long: true, required: true }] })}>Frage hinzufügen</Button>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function FormsTab() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const [editing, setEditing] = useState<Form | null | undefined>(undefined);
  const list = useQuery({ queryKey: ['staff', 'forms', guildId], queryFn: () => api.get<Form[]>(`/guilds/${guildId}/staff/forms`) });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/guilds/${guildId}/staff/forms/${id}`), onSuccess: () => (toast.success('Formular gelöscht'), void qc.invalidateQueries({ queryKey: ['staff', 'forms'] })), onError: toast.error });
  const toggle = useMutation({ mutationFn: (f: Form) => api.put(`/guilds/${guildId}/staff/forms/${f.id}`, { ...f, description: f.description ?? '', open: !f.open }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['staff', 'forms'] }), onError: toast.error });
  return (
    <div className="space-y-4">
      {isAdmin && <div className="flex justify-end"><Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Formular erstellen</Button></div>}
      {list.isLoading ? (
        <LoadingBlock compact />
      ) : !list.data?.length ? (
        <Card><EmptyState icon={FileText} title="Noch keine Formulare" description="Z. B. für Team-, Moderator- oder Event-Bewerbungen." action={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Formular erstellen</Button>} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.data.map((f) => (
            <div key={f.id} className="card space-y-3 p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="mb-1 flex gap-1.5">{f.open ? <Badge color="green" dot>Offen</Badge> : <Badge>Geschlossen</Badge>}{f.pending > 0 && <Badge color="yellow">{f.pending} offen</Badge>}</div>
                  <h3 className="font-semibold">{f.name}</h3>
                  <div className="text-xs text-fg-muted">{f.questions.length} Fragen · {f.total} Bewerbungen · Panel {lookup.channelName(f.panelChannelId)} · Eingang {lookup.channelName(f.reviewChannelId)}</div>
                </div>
                {isAdmin && (
                  <ActionMenu
                    items={[
                      { label: 'Bearbeiten', icon: Pencil, onClick: () => setEditing(f) },
                      { label: f.open ? 'Schließen' : 'Öffnen', icon: Power, onClick: () => toggle.mutate(f) },
                      { label: 'Löschen', icon: Trash2, danger: true, onClick: async () => (await confirm({ title: 'Formular löschen?', message: 'Alle Bewerbungen dazu werden ebenfalls gelöscht.', danger: true, confirmLabel: 'Löschen' })) && del.mutate(f.id) },
                    ]}
                  />
                )}
              </div>
              <ol className="list-inside list-decimal space-y-0.5 text-sm text-fg-muted">{f.questions.map((q, i) => <li key={i}>{q.label}</li>)}</ol>
              {!f.messageId && f.panelChannelId && <div className="text-xs text-amber-300">Panel nicht gesendet – „Bearbeiten“ → Speichern sendet es erneut.</div>}
            </div>
          ))}
        </div>
      )}
      {editing !== undefined && <FormEditor editing={editing} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

// ─────────────────────────── Aufgaben ───────────────────────────

type TStatus = 'TODO' | 'DOING' | 'DONE';
interface Task { id: number; title: string; description: string | null; status: TStatus; priority: 'low' | 'normal' | 'high'; dueAt: string | null; createdAt: string; assigneeId: string | null; assignee: Person | null; creator: Person | null }
const COLUMNS: { id: TStatus; label: string; color: string }[] = [
  { id: 'TODO', label: 'Zu erledigen', color: 'bg-fg-subtle' },
  { id: 'DOING', label: 'In Arbeit', color: 'bg-amber-400' },
  { id: 'DONE', label: 'Erledigt', color: 'bg-emerald-400' },
];
const PRIO = { low: { label: 'niedrig', color: 'green' as const }, normal: { label: 'normal', color: 'gray' as const }, high: { label: 'hoch', color: 'red' as const } };

function toLocal(d: string | null) {
  if (!d) return '';
  const x = new Date(d);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`;
}

function TaskEditor({ editing, onClose }: { editing: Task | null; onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState({ title: editing?.title ?? '', description: editing?.description ?? '', priority: editing?.priority ?? 'normal', status: editing?.status ?? 'TODO', dueAt: toLocal(editing?.dueAt ?? null), assignee: editing?.assignee ? { id: editing.assignee.userId, name: editing.assignee.username } : null as { id: string; name: string } | null });
  const save = useMutation({
    mutationFn: () => {
      const body = { title: d.title, description: d.description, priority: d.priority, status: d.status, dueAt: d.dueAt ? new Date(d.dueAt).toISOString() : null, assigneeId: d.assignee?.id ?? null };
      return editing ? api.patch(`/guilds/${guildId}/staff/tasks/${editing.id}`, body) : api.post(`/guilds/${guildId}/staff/tasks`, body);
    },
    onSuccess: () => (toast.success('Aufgabe gespeichert'), void qc.invalidateQueries({ queryKey: ['staff', 'tasks'] }), onClose()),
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={editing ? `Aufgabe #${editing.id}` : 'Neue Aufgabe'} description="Zuständige werden per DM informiert und bei Fälligkeit erinnert" footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" disabled={!d.title.trim()} loading={save.isPending} onClick={() => save.mutate()}>Speichern</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Titel" className="sm:col-span-2"><Input value={d.title} maxLength={150} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
        <Field label="Beschreibung" className="sm:col-span-2"><Textarea rows={3} maxLength={2000} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
        <Field label="Zuständig" className="sm:col-span-2">{d.assignee ? <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">{d.assignee.name}<Button size="sm" variant="ghost" icon={X} onClick={() => setD({ ...d, assignee: null })} /></div> : <MemberSearch placeholder="Niemand – Team-Mitglied suchen …" onPick={(m) => setD({ ...d, assignee: { id: m.id, name: m.displayName } })} />}</Field>
        <Field label="Priorität">
          <Select value={d.priority} onChange={(e) => setD({ ...d, priority: e.target.value as Task['priority'] })}>
            <option value="low">Niedrig</option>
            <option value="normal">Normal</option>
            <option value="high">Hoch</option>
          </Select>
        </Field>
        <Field label="Status">
          <Select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as TStatus })}>{COLUMNS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select>
        </Field>
        <Field label="Fällig am" className="sm:col-span-2"><Input type="datetime-local" value={d.dueAt} onChange={(e) => setD({ ...d, dueAt: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function TasksTab() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const list = useQuery({ queryKey: ['staff', 'tasks', guildId], queryFn: () => api.get<Task[]>(`/guilds/${guildId}/staff/tasks`) });
  useLive('staff.task', () => void list.refetch());
  const move = useMutation({ mutationFn: ({ id, status }: { id: number; status: TStatus }) => api.patch(`/guilds/${guildId}/staff/tasks/${id}`, { status }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['staff', 'tasks'] }), onError: toast.error });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/guilds/${guildId}/staff/tasks/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['staff', 'tasks'] }), onError: toast.error });
  if (list.isLoading) return <LoadingBlock compact />;
  const order: TStatus[] = ['TODO', 'DOING', 'DONE'];
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Aufgabe erstellen</Button></div>
      <div className="grid gap-4 lg:grid-cols-3">
        {COLUMNS.map((col) => {
          const tasks = (list.data ?? []).filter((t) => t.status === col.id);
          return (
            <div key={col.id} className="rounded-2xl border border-line/70 bg-white/[0.01] p-3">
              <div className="mb-3 flex items-center gap-2 px-1 text-sm font-medium"><span className={cn('h-2 w-2 rounded-full', col.color)} />{col.label}<span className="text-fg-subtle">{tasks.length}</span></div>
              <div className="space-y-2">
                {tasks.map((t) => {
                  const idx = order.indexOf(t.status);
                  const overdue = t.dueAt && t.status !== 'DONE' && new Date(t.dueAt) < new Date();
                  return (
                    <motion.div layout key={t.id} className="card space-y-2 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <button type="button" className="text-left text-sm font-medium hover:text-brand-300" onClick={() => setEditing(t)}>{t.title}</button>
                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => del.mutate(t.id)} />
                      </div>
                      {t.description && <p className="line-clamp-2 text-xs text-fg-muted">{t.description}</p>}
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <Badge color={PRIO[t.priority].color}>{PRIO[t.priority].label}</Badge>
                        {t.dueAt && <span className={cn('flex items-center gap-1', overdue ? 'text-red-300' : 'text-fg-subtle')}><CalendarClock className="h-3 w-3" />{dateTime(t.dueAt)}</span>}
                      </div>
                      <div className="flex items-center justify-between">
                        {t.assignee ? <span className="flex items-center gap-1.5 text-xs text-fg-muted"><Avatar src={t.assignee.avatarUrl} name={t.assignee.username} size={20} />{t.assignee.username}</span> : <span className="text-xs text-fg-subtle">niemand zuständig</span>}
                        <div className="flex">
                          <Button size="sm" variant="ghost" icon={ArrowLeft} disabled={idx === 0} onClick={() => move.mutate({ id: t.id, status: order[idx - 1]! })} />
                          <Button size="sm" variant="ghost" icon={ArrowRight} disabled={idx === 2} onClick={() => move.mutate({ id: t.id, status: order[idx + 1]! })} />
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
                {!tasks.length && <div className="py-6 text-center text-xs text-fg-subtle">Leer</div>}
              </div>
            </div>
          );
        })}
      </div>
      {editing !== undefined && <TaskEditor editing={editing} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

// ─────────────────────────── Einstellungen ───────────────────────────

function SettingsTab() {
  const m = useModuleConfig('staff');
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Team-Manager" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Schichten" description="/schicht start · ende · status" icon={Clock} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Team-Rollen" hint="Dürfen Schichten und /aufgaben nutzen" className="sm:col-span-2"><MultiRoleSelect value={c.staffRoleIds} onChange={(v) => m.update((d) => void (d.staffRoleIds = v))} placeholder="Nur Admins" /></Field>
            <Field label="Rolle während der Schicht"><RoleSelect value={c.onDutyRoleId} onChange={(v) => m.update((d) => void (d.onDutyRoleId = v))} assignable placeholder="Keine" /></Field>
            <Field label="Automatisch beenden nach"><NumberInput value={c.autoEndHours} min={1} max={48} suffix="Std." onChange={(v) => m.update((d) => void (d.autoEndHours = v))} /></Field>
            <Field label="Schicht-Log" className="sm:col-span-2"><ChannelSelect value={c.shiftLogChannelId} onChange={(v) => m.update((d) => void (d.shiftLogChannelId = v))} placeholder="Kein Log" /></Field>
          </div>
        </Card>
        <Card>
          <CardHeader title="Bewerbungen & Aufgaben" icon={Send} />
          <div className="space-y-4 p-5">
            <Field label="Wer darf Bewerbungen bearbeiten?" hint="Zusätzlich alle mit „Server verwalten“"><MultiRoleSelect value={c.reviewRoleIds} onChange={(v) => m.update((d) => void (d.reviewRoleIds = v))} placeholder="Nur Admins" /></Field>
            <Switch label="Bewerber per DM über die Entscheidung informieren" checked={c.dmApplicants} onChange={(v) => m.update((d) => void (d.dmApplicants = v))} />
            <Switch label="Zuständige per DM über neue und fällige Aufgaben informieren" checked={c.dmTasks} onChange={(v) => m.update((d) => void (d.dmTasks = v))} />
          </div>
        </Card>
      </div>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

type Tab = 'overview' | 'applications' | 'forms' | 'tasks' | 'settings';

export default function StaffPage() {
  const [params, setParams] = useSearchParams();
  const tab = (['overview', 'applications', 'forms', 'tasks', 'settings'].includes(params.get('tab') ?? '') ? params.get('tab') : 'overview') as Tab;
  return (
    <>
      <PageHeader title="Team-Manager" description="Bewerbungen, Schichten und Aufgaben für dein Team" icon={Briefcase} />
      <Tabs
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={[
          { id: 'overview', label: 'Übersicht', icon: LayoutDashboard },
          { id: 'applications', label: 'Bewerbungen', icon: FileText },
          { id: 'forms', label: 'Formulare', icon: ClipboardList },
          { id: 'tasks', label: 'Aufgaben', icon: Check },
          { id: 'settings', label: 'Einstellungen', icon: Settings2 },
        ]}
      />
      {tab === 'overview' && <OverviewTab />}
      {tab === 'applications' && <ApplicationsTab />}
      {tab === 'forms' && <FormsTab />}
      {tab === 'tasks' && <TasksTab />}
      {tab === 'settings' && <SettingsTab />}
    </>
  );
}
