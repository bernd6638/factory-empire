import { useMutation, useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { CalendarDays, Clock, Crown, Headphones, HeartHandshake, MessageSquare, PartyPopper, Send, Settings2, Sparkles, Star, TrendingDown, TrendingUp, UserPlus, Users } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, qs } from '../lib/api';
import { cn, num } from '../lib/format';
import { useCan, useGuild, useGuildId, useModuleConfig } from '../hooks/guild';
import { Avatar, Button, Card, CardHeader, EmptyState, ErrorState, Field, LoadingBlock, PageHeader, Select, Switch } from '../components/ui/core';
import { Modal, useToast } from '../components/ui/overlay';
import { ChannelSelect } from '../components/ui/pickers';
import { ModuleToggle, SaveBar } from '../components/ui/module';
import { CHART, ChartTooltip, GradientDefs, axisProps } from '../components/ui/chart';
import { PingPicker, configPing, useDefaultPing } from '../components/ui/ping';

interface Person { userId: string; username: string; avatarUrl: string; value: number }
interface Recap {
  label: string;
  kind: 'month' | 'year';
  totals: { messages: number; voiceMinutes: number; joins: number; leaves: number; modActions: number; activeMembers: number };
  trend: { messages: number | null; activeMembers: number | null };
  members: { start: number | null; end: number | null };
  topChatters: Person[];
  topVoice: Person[];
  mostHelpful: Person[];
  topInviters: Person[];
  starAuthor: Person | null;
  busiestDay: { date: string; messages: number } | null;
  peakHour: number | null;
  hours: number[];
  weekdays: number[];
  favoriteWeekday: string | null;
  daily: { date: string; messages: number }[];
  extras: { giveaways: number; giveawayEntries: number; suggestions: number; suggestionsApproved: number; polls: number; elections: number; tickets: number; countingRecord: number };
  personality: { title: string; emoji: string; text: string };
  empty: boolean;
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const hours = (min: number) => (min >= 600 ? `${num(Math.round(min / 60))} h` : `${Math.round((min / 60) * 10) / 10} h`);

/** Auswahl: laufender Monat, die letzten 12 Monate und die letzten Jahre. */
function periods() {
  const now = new Date();
  const out: { id: string; label: string; q: Record<string, string | number> }[] = [];
  for (let i = 0; i < 13; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({ id: `m${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`, label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}${i === 0 ? ' (läuft)' : ''}`, q: { kind: 'month', year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 } });
  }
  for (let y = now.getUTCFullYear(); y >= now.getUTCFullYear() - 2; y--) out.push({ id: `y${y}`, label: `Jahr ${y}${y === now.getUTCFullYear() ? ' (läuft)' : ''}`, q: { kind: 'year', year: y } });
  return out;
}

function Trend({ v }: { v: number | null }) {
  if (v === null) return null;
  const up = v >= 0;
  return <span className={cn('inline-flex items-center gap-0.5 text-xs font-medium', up ? 'text-emerald-300' : 'text-red-300')}>{up ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}{up ? '+' : ''}{v} %</span>;
}

function Big({ icon: Icon, label, value, sub, delay, tone }: { icon: typeof Users; label: string; value: ReactNode; sub?: ReactNode; delay: number; tone: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, type: 'spring', stiffness: 220, damping: 24 }} className="card relative overflow-hidden p-5">
      <div className={cn('absolute -top-10 -right-10 h-32 w-32 rounded-full opacity-25 blur-2xl', tone)} />
      <Icon className="h-5 w-5 text-fg-muted" />
      <div className="mt-3 text-3xl font-bold tracking-tight tabular-nums">{value}</div>
      <div className="mt-0.5 text-sm text-fg-muted">{label}</div>
      {sub && <div className="mt-2">{sub}</div>}
    </motion.div>
  );
}

function Podium({ title, icon: Icon, people, unit, delay }: { title: string; icon: typeof Users; people: Person[]; unit: (v: number) => string; delay: number }) {
  if (!people.length) return null;
  const [first, ...rest] = people;
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay }} className="card p-5">
      <div className="mb-4 flex items-center gap-2 text-sm font-medium text-fg-muted"><Icon className="h-4 w-4" />{title}</div>
      <div className="flex items-center gap-3">
        <div className="relative">
          <Avatar src={first!.avatarUrl} name={first!.username} size={52} className="ring-2 ring-amber-300/70" />
          <Crown className="absolute -top-3 left-1/2 h-5 w-5 -translate-x-1/2 text-amber-300" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold">{first!.username}</div>
          <div className="text-sm text-fg-muted">{unit(first!.value)}</div>
        </div>
      </div>
      {rest.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-line/60 pt-3">
          {rest.map((p, i) => (
            <div key={p.userId} className="flex items-center gap-2.5 text-sm">
              <span className="w-5 text-center text-fg-subtle">{['🥈', '🥉'][i] ?? i + 2}</span>
              <Avatar src={p.avatarUrl} name={p.username} size={22} />
              <span className="flex-1 truncate">{p.username}</span>
              <span className="text-fg-muted tabular-nums">{unit(p.value)}</span>
            </div>
          ))}
        </div>
      )}
    </motion.div>
  );
}

function PostModal({ q, label, onClose }: { q: Record<string, string | number>; label: string; onClose: () => void }) {
  const guildId = useGuildId();
  const toast = useToast();
  const m = useModuleConfig('recap');
  const [channelId, setChannelId] = useState<string | null>(null);
  const [ping, setPing] = useDefaultPing('recap');
  const post = useMutation({ mutationFn: () => api.post(`/guilds/${guildId}/recap/post`, { ...q, ping, channelId: channelId ?? m.config?.channelId ?? null }), onSuccess: () => (toast.success('Rückblick in Discord gepostet 🎉'), onClose()), onError: toast.error });
  return (
    <Modal open onClose={onClose} size="sm" title={`Rückblick ${label} posten`} footer={<Button variant="primary" icon={Send} loading={post.isPending} disabled={!channelId && !m.config?.channelId} onClick={() => post.mutate()}>Posten</Button>}>
      <div className="space-y-4">
        <Field label="Kanal" hint="Leer = Standardkanal aus den Einstellungen"><ChannelSelect value={channelId ?? m.config?.channelId ?? null} onChange={setChannelId} /></Field>
        <Field label="Wer soll gepingt werden?"><PingPicker compact value={ping} onChange={setPing} /></Field>
      </div>
    </Modal>
  );
}

function SettingsCard() {
  const m = useModuleConfig('recap');
  if (m.isLoading || !m.config) return null;
  const c = m.config;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Server-Rückblick" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <Card>
        <CardHeader title="Automatisch posten" description="Am 1. jedes Monats um die gewählte Uhrzeit (deutsche Zeit)" icon={Settings2} />
        <div className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Kanal"><ChannelSelect value={c.channelId} onChange={(v) => m.update((d) => void (d.channelId = v))} /></Field>
          <Field label="Uhrzeit">
            <Select value={c.hour} onChange={(e) => m.update((d) => void (d.hour = Number(e.target.value)))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00 Uhr</option>)}</Select>
          </Field>
          <Field label="Beim automatischen Rückblick pingen" className="sm:col-span-2"><PingPicker value={configPing(c)} onChange={(v) => m.update((d) => void ((d.ping = v), (d.pingRoleId = null)))} /></Field>
          <div className="space-y-3 pt-1">
            <Switch label="Monatsrückblick" checked={c.monthly} onChange={(v) => m.update((d) => void (d.monthly = v))} />
            <Switch label="Jahresrückblick (1. Januar)" checked={c.yearly} onChange={(v) => m.update((d) => void (d.yearly = v))} />
          </div>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

export default function RecapPage() {
  const guildId = useGuildId();
  const { data: guild } = useGuild();
  const isAdmin = useCan('ADMIN');
  const options = useMemo(periods, []);
  const [sel, setSel] = useState(options[1]!.id); // Standard: letzter abgeschlossener Monat
  const [posting, setPosting] = useState(false);
  const p = options.find((o) => o.id === sel)!;
  const q = useQuery({ queryKey: ['recap', guildId, sel], queryFn: () => api.get<Recap>(`/guilds/${guildId}/recap${qs(p.q)}`), staleTime: 60_000 });
  const r = q.data;
  const peak = r ? Math.max(...r.hours) : 0;
  const wdPeak = r ? Math.max(...r.weekdays) : 0;

  return (
    <>
      <PageHeader
        title="Server-Rückblick"
        description="Euer Server-Jahr und -Monat in Zahlen – wie Spotify Wrapped"
        icon={PartyPopper}
        actions={
          <div className="flex gap-2">
            <Select value={sel} onChange={(e) => setSel(e.target.value)} className="w-52">{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select>
            {isAdmin && <Button variant="primary" icon={Send} disabled={!r || r.empty} onClick={() => setPosting(true)}>In Discord posten</Button>}
          </div>
        }
      />
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !r || r.empty ? (
        <Card><EmptyState icon={PartyPopper} title={`Für ${p.label} gibt es noch keine Daten`} description="Sobald auf dem Server geschrieben und gesprochen wird, füllt sich der Rückblick automatisch." /></Card>
      ) : (
        <div className="space-y-6">
          <motion.div key={sel} initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="relative overflow-hidden rounded-3xl border border-brand-500/30 p-8 sm:p-10" style={{ background: 'radial-gradient(120% 140% at 0% 0%, #5865ff55, transparent 55%), radial-gradient(100% 120% at 100% 100%, #a855f755, transparent 55%), #0b0c12' }}>
            <Sparkles className="absolute top-6 right-6 h-24 w-24 text-white/5" />
            <div className="text-sm font-medium tracking-widest text-brand-200 uppercase">{guild?.name} · {r.label}</div>
            <div className="mt-4 text-5xl sm:text-6xl">{r.personality.emoji}</div>
            <h2 className="mt-3 text-3xl font-bold sm:text-4xl">Ihr seid: {r.personality.title}</h2>
            <p className="mt-2 max-w-xl text-fg-muted">{r.personality.text}</p>
            <div className="mt-6 flex flex-wrap gap-x-8 gap-y-3 text-sm">
              {r.peakHour !== null && <span className="flex items-center gap-2"><Clock className="h-4 w-4 text-brand-300" />Lieblingsuhrzeit {String(r.peakHour).padStart(2, '0')}–{String((r.peakHour + 1) % 24).padStart(2, '0')} Uhr</span>}
              {r.favoriteWeekday && <span className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-brand-300" />am liebsten {r.favoriteWeekday}s</span>}
              {r.busiestDay && <span className="flex items-center gap-2"><Star className="h-4 w-4 text-brand-300" />Rekordtag {new Date(`${r.busiestDay.date}T12:00:00Z`).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })} ({num(r.busiestDay.messages)} Nachrichten)</span>}
            </div>
          </motion.div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Big icon={MessageSquare} label="Nachrichten" value={num(r.totals.messages)} sub={<Trend v={r.trend.messages} />} delay={0.05} tone="bg-brand-500" />
            <Big icon={Users} label="Aktive Mitglieder" value={num(r.totals.activeMembers)} sub={<Trend v={r.trend.activeMembers} />} delay={0.1} tone="bg-accent-500" />
            <Big icon={Headphones} label="Zeit im Voice" value={hours(r.totals.voiceMinutes)} delay={0.15} tone="bg-electric-400" />
            <Big icon={UserPlus} label="Neu beigetreten" value={num(r.totals.joins)} sub={r.members.start !== null && r.members.end !== null ? <span className="text-xs text-fg-muted">{num(r.members.start)} → {num(r.members.end)} Mitglieder</span> : undefined} delay={0.2} tone="bg-emerald-500" />
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Podium title="Fleißigste Schreiber" icon={MessageSquare} people={r.topChatters.slice(0, 3)} unit={(v) => `${num(v)} Nachrichten`} delay={0.1} />
            <Podium title="Voice-Könige" icon={Headphones} people={r.topVoice} unit={hours} delay={0.15} />
            <Podium title="Hilfsbereiteste" icon={HeartHandshake} people={r.mostHelpful} unit={(v) => `${v}× Danke`} delay={0.2} />
            <Podium title="Beste Einlader" icon={UserPlus} people={r.topInviters} unit={(v) => `${v} Einladungen`} delay={0.25} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
            <Card>
              <CardHeader title="Nachrichten pro Tag" icon={TrendingUp} />
              <div className="h-64 px-2 pb-4">
                <ResponsiveContainer>
                  <AreaChart data={r.daily}>
                    <GradientDefs id="recapArea" color={CHART.brand} />
                    <CartesianGrid stroke={CHART.grid} vertical={false} />
                    <XAxis dataKey="date" {...axisProps} tickFormatter={(v: string) => (r.kind === 'year' ? MONTHS[Number(v.slice(5, 7)) - 1]!.slice(0, 3) : v.slice(8, 10))} minTickGap={20} />
                    <YAxis {...axisProps} width={40} />
                    <Tooltip content={<ChartTooltip labelFormatter={(v: string) => new Date(`${v}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' })} />} />
                    <Area type="monotone" dataKey="messages" name="Nachrichten" stroke={CHART.brand} fill="url(#recapArea)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardHeader title="Wochentage" icon={CalendarDays} />
              <div className="h-64 px-2 pb-4">
                <ResponsiveContainer>
                  <BarChart data={r.weekdays.map((v, i) => ({ d: WD[i], v })).slice(1).concat({ d: 'So', v: r.weekdays[0]! })}>
                    <XAxis dataKey="d" {...axisProps} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                    <Bar dataKey="v" name="Nachrichten" radius={[6, 6, 0, 0]}>
                      {r.weekdays.slice(1).concat(r.weekdays[0]!).map((v, i) => <Cell key={i} fill={v === wdPeak && v > 0 ? CHART.violet : '#5865ff66'} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card>
            <CardHeader title="Uhrzeiten" description="Wann am meisten geschrieben wird (deutsche Zeit)" icon={Clock} />
            <div className="h-56 px-2 pb-4">
              <ResponsiveContainer>
                <BarChart data={r.hours.map((v, h) => ({ h: `${h}`, v }))}>
                  <XAxis dataKey="h" {...axisProps} tickFormatter={(v: string) => `${v}h`} interval={2} />
                  <Tooltip content={<ChartTooltip labelFormatter={(v: string) => `${v}:00–${(Number(v) + 1) % 24}:00 Uhr`} />} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                  <Bar dataKey="v" name="Nachrichten" radius={[4, 4, 0, 0]}>
                    {r.hours.map((v, i) => <Cell key={i} fill={v === peak && v > 0 ? CHART.brand : '#5865ff55'} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="flex flex-wrap gap-2">
            {[
              r.starAuthor && `⭐ Star der Hall of Fame: ${r.starAuthor.username} (${r.starAuthor.value} Sterne)`,
              r.extras.giveaways > 0 && `🎁 ${r.extras.giveaways} Giveaways · ${num(r.extras.giveawayEntries)} Teilnahmen`,
              r.extras.suggestions > 0 && `💡 ${r.extras.suggestions} Vorschläge · ${r.extras.suggestionsApproved} angenommen`,
              r.extras.polls > 0 && `📊 ${r.extras.polls} Umfragen`,
              r.extras.elections > 0 && `🗳️ ${r.extras.elections} Wahlen`,
              r.extras.tickets > 0 && `🎫 ${r.extras.tickets} Tickets`,
              r.extras.countingRecord > 0 && `🔢 Zähl-Rekord ${num(r.extras.countingRecord)}`,
              r.totals.modActions > 0 && `🛡️ ${r.totals.modActions} Moderations-Aktionen`,
            ]
              .filter(Boolean)
              .map((t) => <span key={String(t)} className="rounded-full border border-line bg-white/[0.02] px-3 py-1.5 text-sm">{t}</span>)}
          </div>
          {isAdmin && <SettingsCard />}
        </div>
      )}
      {(!r || r.empty) && isAdmin && !q.isLoading && !q.error && <div className="mt-6"><SettingsCard /></div>}
      {posting && <PostModal q={p.q} label={p.label} onClose={() => setPosting(false)} />}
    </>
  );
}
