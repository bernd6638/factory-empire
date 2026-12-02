import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ArrowDown, ArrowUp, ChevronDown, MousePointerClick, Pencil, Plus, RefreshCw, Settings2, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { useLiveContext } from '../lib/live';
import { useCan, useGuildId, useLookup, useModuleConfig, useRoles } from '../hooks/guild';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, Select, Switch, Textarea } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ActionMenu } from '../components/ui/menu';
import { ChannelSelect, RoleSelect } from '../components/ui/pickers';
import { ModuleToggle, SaveBar } from '../components/ui/module';

interface PanelRole { roleId: string; label: string; emoji: string; description: string }
interface Panel {
  id: number;
  channelId: string;
  messageId: string | null;
  title: string;
  description: string | null;
  color: string;
  style: 'buttons' | 'select';
  behavior: 'toggle' | 'unique' | 'add';
  roles: PanelRole[];
  warnings?: string[];
}
type Draft = Omit<Panel, 'id' | 'messageId' | 'description' | 'channelId'> & { description: string; channelId: string | null };

const BEHAVIOR = {
  toggle: { label: 'Umschalten', hint: 'Klicken gibt die Rolle, nochmal klicken entfernt sie' },
  unique: { label: 'Nur eine', hint: 'Eine Rolle aus der Gruppe (z. B. Farben, Altersgruppe)' },
  add: { label: 'Nur hinzufügen', hint: 'Rollen werden vergeben, aber nie entfernt (z. B. Regeln akzeptiert)' },
};

const PRESETS: { name: string; draft: Partial<Draft> }[] = [
  { name: '🎮 Spiele', draft: { title: '🎮 Welche Spiele spielst du?', description: 'Wähle deine Spiele – so findest du Mitspieler und bekommst passende Pings.', behavior: 'toggle', style: 'buttons' } },
  { name: '🔔 Benachrichtigungen', draft: { title: '🔔 Benachrichtigungen', description: 'Wofür möchtest du gepingt werden?', behavior: 'toggle', style: 'buttons' } },
  { name: '🎨 Namensfarbe', draft: { title: '🎨 Wähle deine Namensfarbe', description: 'Du kannst immer nur eine Farbe haben.', behavior: 'unique', style: 'select' } },
];

function blank(): Draft {
  return { channelId: null, title: '', description: '', color: '#5865ff', style: 'buttons', behavior: 'toggle', roles: [] };
}

/** Vorschau so, wie das Panel in Discord aussieht. */
function Preview({ d }: { d: Draft }) {
  const { bot } = useLiveContext();
  return (
    <div className="rounded-xl bg-[#313338] p-4 text-[#dbdee1]">
      <div className="mb-1 flex items-center gap-2 text-sm">
        <span className="font-medium text-white">{bot?.tag?.split('#')[0] ?? 'Discord OS'}</span>
        <span className="rounded bg-[#5865f2] px-1 text-[10px] font-semibold text-white">APP</span>
      </div>
      <div className="rounded border-l-4 bg-[#2b2d31] p-3" style={{ borderColor: d.color }}>
        <div className="font-semibold text-white">{d.title || 'Titel'}</div>
        {d.description && <div className="mt-1 text-sm whitespace-pre-wrap">{d.description}</div>}
        <div className="mt-2 text-xs text-[#949ba4]">{BEHAVIOR[d.behavior].hint}</div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {d.style === 'buttons' ? (
          d.roles.map((r) => <span key={r.roleId} className="rounded bg-[#4e5058] px-3 py-1.5 text-sm text-white">{r.emoji} {r.label || 'Rolle'}</span>)
        ) : (
          <div className="flex w-full items-center justify-between rounded bg-[#1e1f22] px-3 py-2 text-sm text-[#949ba4]">Rollen auswählen … <ChevronDown className="h-4 w-4" /></div>
        )}
      </div>
    </div>
  );
}

function Editor({ editing, onClose }: { editing: Panel | null; onClose: () => void }) {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: allRoles } = useRoles();
  const [d, setD] = useState<Draft>(() => (editing ? { ...editing, description: editing.description ?? '', roles: editing.roles.map((r) => ({ ...r, emoji: r.emoji ?? '', description: r.description ?? '' })) } : blank()));
  const [pick, setPick] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => (editing ? api.put<Panel>(`/guilds/${guildId}/role-panels/${editing.id}`, d) : api.post<Panel>(`/guilds/${guildId}/role-panels`, d)),
    onSuccess: (res) => {
      if (res.warnings?.length) toast.error(`Gespeichert, aber der Bot kann diese Rollen nicht vergeben: ${res.warnings.join(', ')}. Ziehe die Bot-Rolle in den Servereinstellungen nach oben.`);
      else toast.success(editing ? 'Panel aktualisiert' : 'Panel gesendet');
      void qc.invalidateQueries({ queryKey: ['role-panels'] });
      onClose();
    },
    onError: toast.error,
  });
  const addRole = (roleId: string | null) => {
    if (!roleId || d.roles.some((r) => r.roleId === roleId) || d.roles.length >= 25) return;
    const name = allRoles?.find((r) => r.id === roleId)?.name ?? 'Rolle';
    setD({ ...d, roles: [...d.roles, { roleId, label: name.slice(0, 80), emoji: '', description: '' }] });
    setPick(null);
  };
  const updateRole = (i: number, patch: Partial<PanelRole>) => setD({ ...d, roles: d.roles.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const move = (i: number, dir: -1 | 1) => {
    const roles = [...d.roles];
    const [x] = roles.splice(i, 1);
    roles.splice(i + dir, 0, x!);
    setD({ ...d, roles });
  };

  return (
    <Modal open onClose={onClose} size="xl" title={editing ? 'Rollen-Panel bearbeiten' : 'Neues Rollen-Panel'} description="Mitglieder holen sich Rollen selbst per Button oder Auswahlmenü" footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" icon={MousePointerClick} disabled={!d.title.trim() || !d.channelId || !d.roles.length || d.roles.some((r) => !r.label.trim())} loading={save.isPending} onClick={() => save.mutate()}>{editing ? 'Speichern & aktualisieren' : 'Panel senden'}</Button></>}>
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          {!editing && (
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => <Button key={p.name} size="sm" variant="ghost" onClick={() => setD({ ...d, ...p.draft })}>{p.name}</Button>)}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Titel" className="sm:col-span-2"><Input value={d.title} maxLength={256} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
            <Field label="Beschreibung" className="sm:col-span-2"><Textarea rows={2} value={d.description} maxLength={2000} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
            <Field label="Kanal"><ChannelSelect value={d.channelId} onChange={(v) => setD({ ...d, channelId: v })} /></Field>
            <Field label="Farbe"><Input type="color" className="h-10 p-1" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} /></Field>
            <Field label="Darstellung">
              <Select value={d.style} onChange={(e) => setD({ ...d, style: e.target.value as Draft['style'] })}>
                <option value="buttons">Buttons</option>
                <option value="select">Auswahlmenü</option>
              </Select>
            </Field>
            <Field label="Verhalten" hint={BEHAVIOR[d.behavior].hint}>
              <Select value={d.behavior} onChange={(e) => setD({ ...d, behavior: e.target.value as Draft['behavior'] })}>
                {Object.entries(BEHAVIOR).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
            </Field>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">Rollen ({d.roles.length}/25)</span>
            </div>
            <div className="space-y-2">
              {d.roles.map((r, i) => (
                <div key={r.roleId} className="grid grid-cols-[64px_1fr_auto] items-start gap-2 rounded-xl border border-line/70 bg-white/[0.015] p-2 sm:grid-cols-[64px_1fr_1fr_auto]">
                  <Input value={r.emoji} placeholder="😀" maxLength={64} onChange={(e) => updateRole(i, { emoji: e.target.value })} />
                  <Input value={r.label} placeholder="Beschriftung" maxLength={80} onChange={(e) => updateRole(i, { label: e.target.value })} />
                  <Input className="hidden sm:block" value={r.description} placeholder={d.style === 'select' ? 'Beschreibung (optional)' : 'nur im Menü sichtbar'} disabled={d.style !== 'select'} maxLength={100} onChange={(e) => updateRole(i, { description: e.target.value })} />
                  <div className="flex">
                    <Button size="sm" variant="ghost" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} />
                    <Button size="sm" variant="ghost" icon={ArrowDown} disabled={i === d.roles.length - 1} onClick={() => move(i, 1)} />
                    <Button size="sm" variant="ghost" icon={X} onClick={() => setD({ ...d, roles: d.roles.filter((_, j) => j !== i) })} />
                  </div>
                </div>
              ))}
              <RoleSelect value={pick} onChange={addRole} assignable placeholder="+ Rolle hinzufügen …" />
            </div>
          </div>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium tracking-wide text-fg-subtle uppercase">Vorschau</div>
          <Preview d={d} />
        </div>
      </div>
    </Modal>
  );
}

function SettingsCard() {
  const m = useModuleConfig('reactionroles');
  if (m.isLoading || !m.config) return null;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Reaktionsrollen" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <Card>
        <CardHeader title="Verhalten" icon={Settings2} />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Switch label="Bestätigung anzeigen" description="Kurze, nur für das Mitglied sichtbare Meldung nach jedem Klick" checked={m.config.confirm} onChange={(v) => m.update((c) => void (c.confirm = v))} />
          <Switch label="Im Server-Log protokollieren" description="Kategorie „Rollen“" checked={m.config.log} onChange={(v) => m.update((c) => void (c.log = v))} />
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

export default function RolePanelsPage() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = useCan('ADMIN');
  const lookup = useLookup();
  const [editing, setEditing] = useState<Panel | null | undefined>(undefined);
  const list = useQuery({ queryKey: ['role-panels', guildId], queryFn: () => api.get<Panel[]>(`/guilds/${guildId}/role-panels`) });
  const act = useMutation({
    mutationFn: ({ id, path }: { id: number; path: 'publish' | 'delete' }) => (path === 'delete' ? api.del(`/guilds/${guildId}/role-panels/${id}`) : api.post(`/guilds/${guildId}/role-panels/${id}/publish`)),
    onSuccess: (_, v) => (toast.success(v.path === 'delete' ? 'Panel gelöscht' : 'Panel neu gesendet'), void qc.invalidateQueries({ queryKey: ['role-panels'] })),
    onError: toast.error,
  });

  return (
    <>
      <PageHeader title="Reaktionsrollen" description="Rollen-Panels, über die sich Mitglieder ihre Rollen selbst holen" icon={MousePointerClick} actions={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Panel erstellen</Button>} />
      <div className="space-y-6">
        {list.isLoading ? (
          <LoadingBlock />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <Card><EmptyState icon={MousePointerClick} title="Noch keine Rollen-Panels" description="Zum Beispiel für Spiele, Pings, Namensfarben oder Altersgruppen. Der Bot postet eine Nachricht mit Buttons – Mitglieder klicken und bekommen die Rolle." action={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>Panel erstellen</Button>} /></Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {list.data.map((p, i) => (
              <motion.div key={p.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className="card overflow-hidden">
                <div className="h-1" style={{ background: p.color }} />
                <div className="space-y-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold">{p.title}</h3>
                      <div className="text-xs text-fg-muted">{lookup.channelName(p.channelId)} · {p.style === 'buttons' ? 'Buttons' : 'Auswahlmenü'} · {BEHAVIOR[p.behavior].label}</div>
                    </div>
                    {isAdmin && (
                      <ActionMenu
                        items={[
                          { label: 'Bearbeiten', icon: Pencil, onClick: () => setEditing(p) },
                          { label: 'Erneut senden / reparieren', icon: RefreshCw, onClick: () => act.mutate({ id: p.id, path: 'publish' }) },
                          { label: 'Löschen', icon: Trash2, danger: true, onClick: async () => (await confirm({ title: 'Panel löschen?', message: 'Die Nachricht in Discord wird ebenfalls entfernt. Vergebene Rollen bleiben bestehen.', danger: true, confirmLabel: 'Löschen' })) && act.mutate({ id: p.id, path: 'delete' }) },
                        ]}
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {p.roles.map((r) => {
                      const role = lookup.role(r.roleId);
                      return (
                        <span key={r.roleId} className="flex items-center gap-1.5 rounded-lg border border-line/70 bg-white/[0.02] px-2 py-1 text-xs">
                          <span className="h-2 w-2 rounded-full" style={{ background: role?.color && role.color !== '#000000' ? role.color : '#99aab5' }} />
                          {r.emoji} {r.label}
                          {!role && <Badge color="red">gelöscht</Badge>}
                          {role && !role.editable && <Badge color="yellow">Bot zu niedrig</Badge>}
                        </span>
                      );
                    })}
                  </div>
                  {!p.messageId && <div className="text-xs text-amber-300">Nicht gesendet – „Erneut senden“ wählen.</div>}
                </div>
              </motion.div>
            ))}
          </div>
        )}
        <SettingsCard />
      </div>
      {editing !== undefined && <Editor editing={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
}
