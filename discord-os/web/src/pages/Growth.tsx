import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Award, HeartHandshake, Plus, Settings2, UserPlus, Users, X } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { num, relative } from '../lib/format';
import { useCan, useGuildId, useLookup, useModuleConfig } from '../hooks/guild';
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, Input, LoadingBlock, NumberInput, PageHeader, StatCard, Switch, Tabs, Textarea } from '../components/ui/core';
import { Modal, useToast } from '../components/ui/overlay';
import { MultiChannelSelect, ChannelSelect, RoleSelect, TagInput } from '../components/ui/pickers';
import { MemberSearch } from '../components/ui/member';
import { ModuleToggle, SaveBar } from '../components/ui/module';

interface Person { userId: string; username: string; avatarUrl: string }

/** Liste „ab X → Rolle“ für Belohnungen. */
function RewardEditor({ items, unit, onChange }: { items: { at: number; roleId: string }[]; unit: string; onChange: (v: { at: number; roleId: string }[]) => void }) {
  const [at, setAt] = useState(10);
  const [roleId, setRoleId] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      {[...items].sort((a, b) => a.at - b.at).map((r) => (
        <div key={`${r.at}-${r.roleId}`} className="flex items-center gap-3 rounded-lg border border-line/70 px-3 py-2 text-sm">
          <Award className="h-4 w-4 text-amber-300" />
          <span className="flex-1">ab <b>{r.at}</b> {unit}</span>
          <RoleName id={r.roleId} />
          <Button size="sm" variant="ghost" icon={X} onClick={() => onChange(items.filter((x) => x !== r))} />
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-28"><NumberInput value={at} min={1} max={100000} onChange={setAt} /></div>
        <div className="min-w-48 flex-1"><RoleSelect value={roleId} onChange={setRoleId} assignable placeholder="Rolle wählen …" /></div>
        <Button icon={Plus} disabled={!roleId || items.length >= 25} onClick={() => roleId && (onChange([...items, { at, roleId }]), setRoleId(null))}>Hinzufügen</Button>
      </div>
    </div>
  );
}

function RoleName({ id }: { id: string }) {
  const lookup = useLookup();
  const role = lookup.role(id);
  return <Badge color={role ? 'gray' : 'red'}>{role ? `@${role.name}` : 'Rolle gelöscht'}</Badge>;
}

// ─────────────────────────── Reputation ───────────────────────────

interface RepData {
  total: number;
  month: number;
  top: (Person & { rep: number })[];
  recent: { id: number; amount: number; reason: string | null; source: string; createdAt: string; from: Person | null; to: Person | null }[];
  givers: (Person & { count: number })[];
}

function AdjustModal({ onClose }: { onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const [user, setUser] = useState<{ id: string; name: string } | null>(null);
  const [amount, setAmount] = useState(1);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api.post(`/guilds/${guildId}/reputation/adjust`, { userId: user!.id, amount, reason: reason || undefined }),
    onSuccess: () => (toast.success('Reputation angepasst'), void qc.invalidateQueries({ queryKey: ['reputation'] }), onClose()),
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} size="sm" title="Reputation anpassen" footer={<Button variant="primary" disabled={!user || amount === 0} loading={save.isPending} onClick={() => save.mutate()}>Speichern</Button>}>
      <div className="space-y-4">
        <Field label="Mitglied">{user ? <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">{user.name}<Button size="sm" variant="ghost" icon={X} onClick={() => setUser(null)} /></div> : <MemberSearch onPick={(m) => setUser({ id: m.id, name: m.displayName })} />}</Field>
        <Field label="Betrag" hint="Negativ zum Abziehen"><NumberInput value={amount} min={-10000} max={10000} onChange={setAmount} /></Field>
        <Field label="Grund"><Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function ReputationTab() {
  const guildId = useGuildId();
  const isAdmin = useCan('ADMIN');
  const m = useModuleConfig('reputation');
  const [adjusting, setAdjusting] = useState(false);
  const data = useQuery({ queryKey: ['reputation', guildId], queryFn: () => api.get<RepData>(`/guilds/${guildId}/reputation`) });
  useLive('reputation.given', () => void data.refetch());
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  const d = data.data;
  const medals = ['🥇', '🥈', '🥉'];
  return (
    <div className="space-y-4">
      <ModuleToggle name="Reputation" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Vergaben gesamt" value={num(d?.total)} icon={HeartHandshake} accent="violet" />
        <StatCard label="Letzte 30 Tage" value={num(d?.month)} icon={Users} delay={0.04} />
        <StatCard label="Spitzenreiter" value={d?.top[0] ? num(d.top[0].rep) : '—'} icon={Award} accent="yellow" delay={0.08} hint={d?.top[0]?.username} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Rangliste" icon={Award} actions={isAdmin && <Button size="sm" variant="ghost" onClick={() => setAdjusting(true)}>Anpassen</Button>} />
          <div className="divide-y divide-line/60">
            {(d?.top ?? []).slice(0, 15).map((t, i) => (
              <div key={t.userId} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span className="w-6 text-center">{medals[i] ?? <span className="text-fg-subtle">{i + 1}</span>}</span>
                <Avatar src={t.avatarUrl} name={t.username} size={28} />
                <span className="flex-1 truncate">{t.username}</span>
                <Badge color="violet">💖 {num(t.rep)}</Badge>
              </div>
            ))}
            {!d?.top.length && <EmptyState icon={HeartHandshake} title="Noch keine Reputation" description="Mitglieder bedanken sich mit /rep @Name oder einfach mit „Danke @Name“." />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Zuletzt vergeben" icon={HeartHandshake} />
          <div className="max-h-[480px] divide-y divide-line/60 overflow-y-auto">
            {(d?.recent ?? []).map((r) => (
              <div key={r.id} className="px-5 py-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <b>{r.from?.username}</b> → <b>{r.to?.username}</b>
                  <Badge color={r.amount > 0 ? 'green' : 'red'}>{r.amount > 0 ? `+${r.amount}` : r.amount}</Badge>
                  {r.source === 'thanks' && <Badge>„Danke“</Badge>}
                  {r.source === 'admin' && <Badge color="yellow">Team</Badge>}
                  <span className="ml-auto text-xs text-fg-subtle">{relative(r.createdAt)}</span>
                </div>
                {r.reason && <div className="truncate text-xs text-fg-muted">{r.reason}</div>}
              </div>
            ))}
          </div>
        </Card>
      </div>
      <Card>
        <CardHeader title="Einstellungen" description="Befehle: /rep @Name [Grund] und /reputation" icon={Settings2} />
        <div className="grid gap-4 p-5 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Wartezeit zwischen Vergaben"><NumberInput value={c.cooldownHours} min={0} max={168} suffix="Std." onChange={(v) => m.update((x) => void (x.cooldownHours = v))} /></Field>
              <Field label="Gleiche Person erneut"><NumberInput value={c.sameTargetHours} min={0} max={720} suffix="Std." onChange={(v) => m.update((x) => void (x.sameTargetHours = v))} /></Field>
            </div>
            <Switch label="„Danke @Name“ automatisch erkennen" description="Auch Antworten auf Nachrichten zählen; reagiert mit 💖" checked={c.thanksDetection} onChange={(v) => m.update((x) => void (x.thanksDetection = v))} />
            <Field label="Dankeswörter"><TagInput value={c.thanksWords} max={30} onChange={(v) => m.update((x) => void (x.thanksWords = v))} /></Field>
            <Field label="Ignorierte Kanäle"><MultiChannelSelect value={c.ignoredChannelIds} onChange={(v) => m.update((x) => void (x.ignoredChannelIds = v))} /></Field>
            <Switch label="Neue Belohnungsrollen ankündigen" checked={c.announce} onChange={(v) => m.update((x) => void (x.announce = v))} />
          </div>
          <Field label="Belohnungsrollen">
            <RewardEditor unit="Reputation" items={c.rewards.map((r) => ({ at: r.rep, roleId: r.roleId }))} onChange={(v) => m.update((x) => void (x.rewards = v.map((r) => ({ rep: r.at, roleId: r.roleId }))))} />
          </Field>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
      {adjusting && <AdjustModal onClose={() => setAdjusting(false)} />}
    </div>
  );
}

// ─────────────────────────── Einladungen ───────────────────────────

interface InviteData {
  status: { canTrack: boolean; cached: number } | null;
  total: number;
  fake: number;
  unknown: number;
  leaderboard: (Person & { total: number; left: number; fake: number; net: number })[];
  recent: { id: number; code: string | null; fake: boolean; joinedAt: string; leftAt: string | null; user: Person | null; inviter: Person | null }[];
}

function InvitesTab() {
  const guildId = useGuildId();
  const m = useModuleConfig('invites');
  const data = useQuery({ queryKey: ['invites', guildId], queryFn: () => api.get<InviteData>(`/guilds/${guildId}/invites`) });
  useLive(['invites.join', 'invites.leave'], () => void data.refetch());
  if (m.isLoading || !m.config) return <LoadingBlock compact />;
  const c = m.config;
  const d = data.data;
  const medals = ['🥇', '🥈', '🥉'];
  return (
    <div className="space-y-4">
      <ModuleToggle name="Einladungs-Tracker" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      {d?.status && !d.status.canTrack && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Dem Bot fehlt die Berechtigung „Server verwalten“ – ohne sie kann Discord nicht verraten, welche Einladung benutzt wurde.
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Erfasste Beitritte" value={num(d?.total)} icon={UserPlus} accent="blue" />
        <StatCard label="Neue Konten (Fake-Verdacht)" value={num(d?.fake)} icon={AlertTriangle} accent="yellow" delay={0.04} />
        <StatCard label="Einladung unbekannt" value={num(d?.unknown)} icon={Users} delay={0.08} hint="z. B. Vanity-Link oder Server-Entdecken" />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Rangliste" description="Gültig = beigetreten, nicht wieder gegangen, kein neues Konto" icon={Award} />
          <div className="divide-y divide-line/60">
            {(d?.leaderboard ?? []).slice(0, 15).map((t, i) => (
              <div key={t.userId} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span className="w-6 text-center">{medals[i] ?? <span className="text-fg-subtle">{i + 1}</span>}</span>
                <Avatar src={t.avatarUrl} name={t.username} size={28} />
                <span className="flex-1 truncate">{t.username}</span>
                <span className="text-xs text-fg-subtle">{t.total} ges. · {t.left} weg · {t.fake} neu</span>
                <Badge color="blue">{num(t.net)}</Badge>
              </div>
            ))}
            {!d?.leaderboard.length && <EmptyState icon={UserPlus} title="Noch keine Daten" description="Sobald jemand über eine Einladung beitritt, erscheint hier, wer eingeladen hat." />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Letzte Beitritte" icon={UserPlus} />
          <div className="max-h-[480px] divide-y divide-line/60 overflow-y-auto">
            {(d?.recent ?? []).map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <Avatar src={r.user?.avatarUrl} name={r.user?.username} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="truncate"><b>{r.user?.username}</b> {r.inviter ? <>via <b>{r.inviter.username}</b></> : <span className="text-fg-subtle">unbekannt</span>}</div>
                  <div className="text-xs text-fg-subtle">{relative(r.joinedAt)}{r.code ? ` · ${r.code}` : ''}</div>
                </div>
                {r.fake && <Badge color="yellow">neues Konto</Badge>}
                {r.leftAt && <Badge color="red">gegangen</Badge>}
              </div>
            ))}
          </div>
        </Card>
      </div>
      <Card>
        <CardHeader title="Einstellungen" description="Befehl: /einladungen [@Name]" icon={Settings2} />
        <div className="grid gap-4 p-5 lg:grid-cols-2">
          <div className="space-y-4">
            <Field label="Log-Kanal" hint="Hier meldet der Bot jeden Beitritt mit Einlader"><ChannelSelect value={c.logChannelId} onChange={(v) => m.update((x) => void (x.logChannelId = v))} placeholder="Keine Meldung" /></Field>
            <Field label="Nachricht" hint="{user} {inviter} {inviterMention} {invites} {code}"><Textarea rows={2} maxLength={500} value={c.joinMessage} onChange={(e) => m.update((x) => void (x.joinMessage = e.target.value))} /></Field>
            <Field label="Nachricht, wenn unbekannt" hint="{user}"><Input maxLength={500} value={c.unknownMessage} onChange={(e) => m.update((x) => void (x.unknownMessage = e.target.value))} /></Field>
            <Field label="Neue Konten gelten als Fake, wenn jünger als" hint="0 = aus"><NumberInput value={c.fakeAccountDays} min={0} max={365} suffix="Tage" onChange={(v) => m.update((x) => void (x.fakeAccountDays = v))} /></Field>
          </div>
          <Field label="Belohnungsrollen (gültige Einladungen)">
            <RewardEditor unit="Einladungen" items={c.rewards.map((r) => ({ at: r.invites, roleId: r.roleId }))} onChange={(v) => m.update((x) => void (x.rewards = v.map((r) => ({ invites: r.at, roleId: r.roleId }))))} />
          </Field>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

export default function GrowthPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'invites' ? 'invites' : 'reputation';
  return (
    <>
      <PageHeader title="Reputation & Einladungen" description="Wer hilft am meisten, wer bringt die meisten Leute auf den Server?" icon={HeartHandshake} />
      <Tabs value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} tabs={[{ id: 'reputation', label: 'Reputation', icon: HeartHandshake }, { id: 'invites', label: 'Einladungen', icon: UserPlus }]} />
      {tab === 'reputation' ? <ReputationTab /> : <InvitesTab />}
    </>
  );
}

