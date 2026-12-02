import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, CalendarDays, CheckCircle2, ExternalLink, Hash, Plus, RefreshCw, RotateCcw, Send, ShieldCheck, Sparkles, Star, Trash2, Trophy, UserX, XCircle } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { num, relative } from '../lib/format';
import { useCan, useGuildId, useLookup, useModuleConfig } from '../hooks/guild';
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, LoadingBlock, NumberInput, PageHeader, Select, StatCard, Switch, Tabs, Textarea } from '../components/ui/core';
import { useConfirm, useToast } from '../components/ui/overlay';
import { ChannelSelect, MultiChannelSelect, RoleSelect } from '../components/ui/pickers';
import { ModuleToggle, SaveBar } from '../components/ui/module';

function Hint({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-2 rounded-xl border border-line/70 bg-white/[0.015] px-4 py-3 text-sm text-fg-muted"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" /><div>{children}</div></div>;
}

// ─────────────────────────── Verifizierung ───────────────────────────

interface VerifyStatus {
  verifiedRole: { id: string; exists: boolean; manageable: boolean } | null;
  unverifiedRole: { id: string; exists: boolean; manageable: boolean } | null;
  canKick: boolean;
  stats: { verified: number; failed: number; kicked: number };
  waiting: number;
}

function VerificationTab() {
  const guildId = useGuildId();
  const toast = useToast();
  const isAdmin = useCan('ADMIN');
  const m = useModuleConfig('verification');
  const status = useQuery({ queryKey: ['verification', guildId], queryFn: () => api.get<VerifyStatus>(`/guilds/${guildId}/community/verification`), retry: false });
  useLive(['verification.done', 'verification.kicked'], () => void status.refetch());
  const publish = useMutation({
    mutationFn: () => api.post<{ updated: boolean }>(`/guilds/${guildId}/community/verification/publish`),
    onSuccess: (r) => (toast.success(r.updated ? 'Panel aktualisiert' : 'Panel gesendet'), void status.refetch()),
    onError: toast.error,
  });
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  const s = status.data;
  const roleProblem = s?.verifiedRole && (!s.verifiedRole.exists || !s.verifiedRole.manageable);
  return (
    <div className="space-y-4">
      <ModuleToggle name="Verifizierung" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Verifiziert" value={num(s?.stats.verified)} icon={CheckCircle2} accent="green" />
        <StatCard label="Fehlversuche" value={num(s?.stats.failed)} icon={XCircle} accent="red" delay={0.04} />
        <StatCard label="Gekickt (Frist)" value={num(s?.stats.kicked)} icon={UserX} accent="yellow" delay={0.08} />
        <StatCard label="Warten noch" value={num(s?.waiting)} icon={ShieldCheck} accent="blue" delay={0.12} />
      </div>
      <Hint>
        So richtest du es ein: Erstelle eine Rolle <b>„Verifiziert“</b> und gib nur ihr Zugriff auf deine Kanäle. Neue Mitglieder sehen dann nur den Verifizierungs-Kanal, klicken auf den Button und bekommen die Rolle. Die Bot-Rolle muss <b>über</b> der Verifiziert-Rolle stehen.
      </Hint>
      {roleProblem && <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-200">Der Bot kann die Rolle „Verifiziert“ nicht vergeben. Ziehe die Bot-Rolle in den Servereinstellungen über diese Rolle.</div>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Ablauf" icon={ShieldCheck} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Methode" className="sm:col-span-2">
              <Select value={c.mode} onChange={(e) => m.update((d) => void (d.mode = e.target.value as 'button'))}>
                <option value="button">Button – ein Klick genügt</option>
                <option value="captcha">Sicherheitscode – Code abtippen (stoppt Bots)</option>
              </Select>
            </Field>
            <Field label="Rolle „Verifiziert“"><RoleSelect value={c.verifiedRoleId} onChange={(v) => m.update((d) => void (d.verifiedRoleId = v))} assignable /></Field>
            <Field label="Rolle „Unverifiziert“" hint="Optional – beim Beitritt vergeben"><RoleSelect value={c.unverifiedRoleId} onChange={(v) => m.update((d) => void (d.unverifiedRoleId = v))} assignable placeholder="Keine" /></Field>
            <Field label="Mindestalter des Kontos" hint="0 = aus"><NumberInput value={c.minAccountAgeDays} min={0} max={365} suffix="Tage" onChange={(v) => m.update((d) => void (d.minAccountAgeDays = v))} /></Field>
            <Field label="Kicken, wenn nicht verifiziert nach" hint={s && !s.canKick ? '⚠️ Bot darf nicht kicken' : '0 = nie'}><NumberInput value={c.kickAfterMinutes} min={0} max={10080} suffix="Min." onChange={(v) => m.update((d) => void (d.kickAfterMinutes = v))} /></Field>
            <Field label="Log-Kanal" className="sm:col-span-2"><ChannelSelect value={c.logChannelId} onChange={(v) => m.update((d) => void (d.logChannelId = v))} placeholder="Kein Log" /></Field>
          </div>
        </Card>
        <Card>
          <CardHeader title="Panel" icon={Send} actions={isAdmin && <Button size="sm" variant="primary" icon={Send} disabled={m.dirty} loading={publish.isPending} onClick={() => publish.mutate()}>{c.panel.messageId ? 'Aktualisieren' : 'Senden'}</Button>} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Kanal" className="sm:col-span-2" hint={m.dirty ? 'Erst speichern, dann senden' : undefined}><ChannelSelect value={c.panel.channelId} onChange={(v) => m.update((d) => void ((d.panel.channelId = v), (d.panel.messageId = null)))} /></Field>
            <Field label="Titel" className="sm:col-span-2"><Input value={c.panel.title} maxLength={256} onChange={(e) => m.update((d) => void (d.panel.title = e.target.value))} /></Field>
            <Field label="Text" className="sm:col-span-2"><Textarea rows={4} value={c.panel.description} maxLength={2000} onChange={(e) => m.update((d) => void (d.panel.description = e.target.value))} /></Field>
            <Field label="Button-Text"><Input value={c.panel.buttonLabel} maxLength={80} onChange={(e) => m.update((d) => void (d.panel.buttonLabel = e.target.value))} /></Field>
            <Field label="Farbe"><Input type="color" className="h-10 p-1" value={c.panel.color} onChange={(e) => m.update((d) => void (d.panel.color = e.target.value))} /></Field>
          </div>
        </Card>
      </div>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

// ─────────────────────────── Starboard ───────────────────────────

interface StarData {
  total: number;
  top: { messageId: string; stars: number; createdAt: string; url: string; author: { username: string; avatarUrl: string } }[];
  authors: { userId: string; username: string; avatarUrl: string; posts: number; stars: number }[];
}

function StarboardTab() {
  const guildId = useGuildId();
  const m = useModuleConfig('starboard');
  const data = useQuery({ queryKey: ['starboard', guildId], queryFn: () => api.get<StarData>(`/guilds/${guildId}/community/starboard`) });
  useLive('starboard.new', () => void data.refetch());
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Starboard" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader title="Einstellungen" icon={Star} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Starboard-Kanal" hint="z. B. #hall-of-fame"><ChannelSelect value={c.channelId} onChange={(v) => m.update((d) => void (d.channelId = v))} /></Field>
            <Field label="Emoji" hint="⭐ oder eigenes Emoji als <:name:id>"><Input value={c.emoji} maxLength={64} onChange={(e) => m.update((d) => void (d.emoji = e.target.value))} /></Field>
            <Field label="Benötigte Reaktionen"><NumberInput value={c.threshold} min={1} max={100} onChange={(v) => m.update((d) => void (d.threshold = v))} /></Field>
            <Field label="Farbe"><Input type="color" className="h-10 p-1" value={c.color} onChange={(e) => m.update((d) => void (d.color = e.target.value))} /></Field>
            <Field label="Ignorierte Kanäle" className="sm:col-span-2"><MultiChannelSelect value={c.ignoredChannelIds} onChange={(v) => m.update((d) => void (d.ignoredChannelIds = v))} /></Field>
            <Switch label="Eigene Nachricht bewerten zählt" checked={c.allowSelfStar} onChange={(v) => m.update((d) => void (d.allowSelfStar = v))} />
            <Switch label="Bot-Nachrichten ignorieren" checked={c.ignoreBots} onChange={(v) => m.update((d) => void (d.ignoreBots = v))} />
            <Switch label="Unter der Schwelle wieder entfernen" checked={c.removeBelowThreshold} onChange={(v) => m.update((d) => void (d.removeBelowThreshold = v))} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Hall of Fame" description={`${num(data.data?.total)} Beiträge`} icon={Trophy} />
          <div className="divide-y divide-line/60">
            {(data.data?.top ?? []).slice(0, 8).map((t) => (
              <a key={t.messageId} href={t.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-white/[0.02]">
                <Avatar src={t.author.avatarUrl} name={t.author.username} size={28} />
                <span className="min-w-0 flex-1 truncate">{t.author.username} <span className="text-fg-subtle">· {relative(t.createdAt)}</span></span>
                <Badge color="yellow">{c.emoji.startsWith('<') ? '⭐' : c.emoji} {t.stars}</Badge>
                <ExternalLink className="h-3.5 w-3.5 text-fg-subtle" />
              </a>
            ))}
            {!data.data?.top.length && <div className="px-5 py-8 text-center text-sm text-fg-subtle">Noch nichts – reagiert mit {c.emoji.startsWith('<') ? 'dem Emoji' : c.emoji} auf richtig gute Nachrichten!</div>}
          </div>
          {(data.data?.authors.length ?? 0) > 0 && (
            <div className="border-t border-line/60 px-5 py-3 text-xs text-fg-muted">
              Meiste Sterne: {data.data!.authors.slice(0, 3).map((a) => `${a.username} (${a.stars})`).join(' · ')}
            </div>
          )}
        </Card>
      </div>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

// ─────────────────────────── Zähl-Kanal ───────────────────────────

interface CountState { current: number; highscore: number; highscoreAt: string | null; fails: number; total: number; lastUserId: string | null; lastUsername: string | null }

function CountingTab() {
  const guildId = useGuildId();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const m = useModuleConfig('counting');
  const [setTo, setSetTo] = useState(0);
  const state = useQuery({ queryKey: ['counting', guildId], queryFn: () => api.get<CountState>(`/guilds/${guildId}/community/counting`) });
  useLive('counting.update', () => void state.refetch());
  const setCount = useMutation({ mutationFn: (current: number) => api.post(`/guilds/${guildId}/community/counting/set`, { current }), onSuccess: () => (toast.success('Zähler gesetzt'), void state.refetch()), onError: toast.error });
  const resetStats = useMutation({ mutationFn: () => api.post(`/guilds/${guildId}/community/counting/reset-stats`), onSuccess: () => (toast.success('Statistik zurückgesetzt'), void state.refetch()), onError: toast.error });
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  const s = state.data;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Zähl-Kanal" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Aktuelle Zahl" value={num(s?.current)} icon={Hash} accent="violet" live hint={s?.lastUsername ? `Zuletzt: ${s.lastUsername}` : `Nächste: ${num((s?.current ?? 0) + 1)}`} />
        <StatCard label="Rekord" value={num(s?.highscore)} icon={Trophy} accent="yellow" delay={0.04} hint={s?.highscoreAt ? relative(s.highscoreAt) : undefined} />
        <StatCard label="Richtig gezählt" value={num(s?.total)} icon={CheckCircle2} accent="green" delay={0.08} />
        <StatCard label="Fehler" value={num(s?.fails)} icon={XCircle} accent="red" delay={0.12} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Regeln" icon={Hash} />
          <div className="grid gap-4 p-5">
            <Field label="Zähl-Kanal" hint="Am besten ein eigener Kanal, z. B. #zählen"><ChannelSelect value={c.channelId} onChange={(v) => m.update((d) => void (d.channelId = v))} /></Field>
            <Switch label="Bei Fehler von vorne beginnen" description="Sonst wird der Fehler nur markiert und es geht weiter" checked={c.resetOnFail} onChange={(v) => m.update((d) => void (d.resetOnFail = v))} />
            <Switch label="Zweimal hintereinander erlaubt" checked={c.allowSameUserTwice} onChange={(v) => m.update((d) => void (d.allowSameUserTwice = v))} />
            <Switch label="Rechenaufgaben erlauben" description="z. B. „6*7“ statt 42" checked={c.allowMath} onChange={(v) => m.update((d) => void (d.allowMath = v))} />
            <Switch label="Falsche Zahlen löschen" description="Nur wenn nicht von vorne begonnen wird" checked={c.deleteWrong} disabled={c.resetOnFail} onChange={(v) => m.update((d) => void (d.deleteWrong = v))} />
            <Switch label="Rekorde und Hunderter feiern" checked={c.celebrate} onChange={(v) => m.update((d) => void (d.celebrate = v))} />
          </div>
        </Card>
        {isAdmin && (
          <Card>
            <CardHeader title="Verwaltung" icon={RotateCcw} />
            <div className="space-y-4 p-5">
              <Field label="Zähler setzen" hint="Der nächste muss diese Zahl + 1 schreiben">
                <div className="flex gap-2">
                  <NumberInput value={setTo} min={0} max={1_000_000_000} onChange={setSetTo} />
                  <Button loading={setCount.isPending} onClick={() => setCount.mutate(setTo)}>Setzen</Button>
                </div>
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button icon={RotateCcw} onClick={async () => (await confirm({ title: 'Zähler auf 0 setzen?', message: 'Im Kanal wird angekündigt, dass es wieder bei 1 losgeht.', confirmLabel: 'Zurücksetzen' })) && setCount.mutate(0)}>Zähler auf 0</Button>
                <Button variant="ghost" icon={Trash2} onClick={async () => (await confirm({ title: 'Statistik zurücksetzen?', message: 'Rekord, Fehler und Gesamtzahl werden gelöscht. Die aktuelle Zahl bleibt.', danger: true, confirmLabel: 'Zurücksetzen' })) && resetStats.mutate()}>Statistik löschen</Button>
              </div>
            </div>
          </Card>
        )}
      </div>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

// ─────────────────────────── Statistik-Kanäle & Wochenbericht ───────────────────────────

const STAT_PRESETS = ['👥 Mitglieder: {members}', '🟢 Online: {online}', '🙋 Menschen: {humans}', '🤖 Bots: {bots}', '🎙️ Im Voice: {voice}', '💎 Boosts: {boosts}', '💬 Heute: {messagesToday}', '🔢 Zähl-Rekord: {record}'];
const VARS = ['{members}', '{humans}', '{bots}', '{online}', '{voice}', '{boosts}', '{boostTier}', '{channels}', '{roles}', '{messagesToday}', '{record}'];
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

function fill(template: string, vars: Record<string, number | string> | undefined) {
  return template.replace(/\{([a-zA-Z]+)\}/g, (mm, k: string) => (vars && vars[k] !== undefined ? (typeof vars[k] === 'number' ? (vars[k] as number).toLocaleString('de-DE') : String(vars[k])) : mm)).slice(0, 100);
}

function StatsTab() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const m = useModuleConfig('serverstats');
  const [template, setTemplate] = useState(STAT_PRESETS[0]!);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const preview = useQuery({ queryKey: ['serverstats', guildId], queryFn: () => api.get<Record<string, number>>(`/guilds/${guildId}/community/serverstats/preview`), retry: false, refetchInterval: 60_000 });
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['module', guildId, 'serverstats'] });
    void qc.invalidateQueries({ queryKey: ['channels', guildId] });
  };
  const create = useMutation({ mutationFn: () => api.post(`/guilds/${guildId}/community/serverstats/channels`, { template, categoryId }), onSuccess: () => (toast.success('Statistik-Kanal erstellt'), reload()), onError: toast.error });
  const refresh = useMutation({ mutationFn: () => api.post<{ updated: number }>(`/guilds/${guildId}/community/serverstats/refresh`), onSuccess: (r) => toast.success(r.updated ? `${r.updated} Kanal/Kanäle aktualisiert` : 'Alles aktuell'), onError: toast.error });
  const report = useMutation({ mutationFn: () => api.post(`/guilds/${guildId}/community/serverstats/report`), onSuccess: () => toast.success('Wochenbericht gesendet'), onError: toast.error });
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  const r = c.weeklyReport;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Statistik-Kanäle" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Statistik-Kanäle" description="Kanalnamen als Live-Zähler – aktualisiert alle 10 Minuten (Discord-Limit)" icon={BarChart3} actions={isAdmin && c.channels.length > 0 && <Button size="sm" variant="ghost" icon={RefreshCw} loading={refresh.isPending} disabled={m.dirty} onClick={() => refresh.mutate()}>Jetzt</Button>} />
          <div className="space-y-2 p-5">
            {c.channels.map((s, i) => (
              <div key={s.channelId} className="flex items-center gap-2">
                <div className="w-40 shrink-0 truncate text-xs text-fg-subtle" title={lookup.channelName(s.channelId)}>{lookup.channel(s.channelId) ? lookup.channelName(s.channelId) : '⚠️ Kanal gelöscht'}</div>
                <Input value={s.template} maxLength={100} onChange={(e) => m.update((d) => void (d.channels[i]!.template = e.target.value))} />
                <span className="hidden w-44 shrink-0 truncate text-xs text-fg-muted lg:block">→ {fill(s.template, preview.data)}</span>
                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => m.update((d) => void d.channels.splice(i, 1))} />
              </div>
            ))}
            {!c.channels.length && <div className="text-sm text-fg-subtle">Noch keine Statistik-Kanäle.</div>}
            {isAdmin && c.channels.length < 10 && (
              <div className="mt-4 space-y-3 rounded-xl border border-dashed border-line-strong p-4">
                <div className="text-sm font-medium">Neuen Zähler anlegen</div>
                <div className="flex flex-wrap gap-1.5">
                  {STAT_PRESETS.map((p) => <button key={p} type="button" onClick={() => setTemplate(p)} className={`rounded-lg border px-2 py-1 text-xs ${template === p ? 'border-brand-500/50 bg-brand-500/10 text-brand-200' : 'border-line text-fg-muted hover:text-fg'}`}>{p}</button>)}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Vorlage" hint={VARS.join(' ')}><Input value={template} maxLength={100} onChange={(e) => setTemplate(e.target.value)} /></Field>
                  <Field label="Kategorie"><ChannelSelect value={categoryId} kinds={['category']} onChange={setCategoryId} placeholder="Oben (keine)" /></Field>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm text-fg-muted">Vorschau: <b className="text-fg">{fill(template, preview.data)}</b></span>
                  <Button variant="primary" size="sm" icon={Plus} disabled={!template.trim() || m.dirty} loading={create.isPending} onClick={() => create.mutate()}>Kanal erstellen</Button>
                </div>
                <div className="text-xs text-fg-subtle">Der Bot erstellt einen gesperrten Sprachkanal, dem niemand beitreten kann.</div>
              </div>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Wochenbericht" description="Fasst die Woche automatisch zusammen: Nachrichten, aktive Mitglieder, Voice, Wachstum und die Top-Schreiber" icon={CalendarDays} actions={isAdmin && <Button size="sm" variant="ghost" icon={Send} disabled={!r.channelId || m.dirty} loading={report.isPending} onClick={() => report.mutate()}>Jetzt senden</Button>} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <div className="sm:col-span-2"><Switch label="Wochenbericht aktiv" checked={r.enabled} onChange={(v) => m.update((d) => void (d.weeklyReport.enabled = v))} /></div>
            <Field label="Kanal" className="sm:col-span-2"><ChannelSelect value={r.channelId} onChange={(v) => m.update((d) => void (d.weeklyReport.channelId = v))} /></Field>
            <Field label="Wochentag">
              <Select value={r.weekday} onChange={(e) => m.update((d) => void (d.weeklyReport.weekday = Number(e.target.value)))}>
                {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
              </Select>
            </Field>
            <Field label="Uhrzeit">
              <Select value={r.hour} onChange={(e) => m.update((d) => void (d.weeklyReport.hour = Number(e.target.value)))}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00 Uhr</option>)}
              </Select>
            </Field>
            <Field label="Zeitzone"><Input value={r.timezone} maxLength={64} onChange={(e) => m.update((d) => void (d.weeklyReport.timezone = e.target.value))} /></Field>
            <Field label="Top-Liste"><NumberInput value={r.topCount} min={3} max={10} suffix="Plätze" onChange={(v) => m.update((d) => void (d.weeklyReport.topCount = v))} /></Field>
          </div>
        </Card>
      </div>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

type Tab = 'verification' | 'starboard' | 'counting' | 'stats';

export default function CommunityPage() {
  const [params, setParams] = useSearchParams();
  const tab = (['verification', 'starboard', 'counting', 'stats'].includes(params.get('tab') ?? '') ? params.get('tab') : 'verification') as Tab;
  return (
    <>
      <PageHeader title="Community-Tools" description="Verifizierung, Starboard, Zähl-Kanal, Statistik-Kanäle und Wochenbericht" icon={Sparkles} />
      <Tabs
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={[
          { id: 'verification', label: 'Verifizierung', icon: ShieldCheck },
          { id: 'starboard', label: 'Starboard', icon: Star },
          { id: 'counting', label: 'Zähl-Kanal', icon: Hash },
          { id: 'stats', label: 'Statistik & Wochenbericht', icon: BarChart3 },
        ]}
      />
      {tab === 'verification' && <VerificationTab />}
      {tab === 'starboard' && <StarboardTab />}
      {tab === 'counting' && <CountingTab />}
      {tab === 'stats' && <StatsTab />}
    </>
  );
}
