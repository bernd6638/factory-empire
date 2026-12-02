import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { AlertTriangle, DatabaseBackup, Download, History, Plus, RotateCcw, Settings2, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { dateTime, relative } from '../lib/format';
import { useCan, useGuildId, useModuleConfig } from '../hooks/guild';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, NumberInput, PageHeader, Switch } from '../components/ui/core';
import { Modal, useConfirm, useToast } from '../components/ui/overlay';
import { ModuleToggle, SaveBar } from '../components/ui/module';

interface Backup { id: number; name: string; auto: boolean; stats: { roles?: number; channels?: number; modules?: number }; sizeBytes: number; createdAt: string }
interface Preview { createRoles: string[]; createChannels: { name: string; type: number; parent: string | null }[]; existingRoles: number; existingChannels: number }

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function RestoreModal({ b, onClose }: { b: Backup; onClose: () => void }) {
  const guildId = useGuildId();
  const toast = useToast();
  const isOwner = useCan('OWNER');
  const [structure, setStructure] = useState(true);
  const [modules, setModules] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const preview = useQuery({ queryKey: ['backup-preview', guildId, b.id], queryFn: () => api.get<Preview>(`/guilds/${guildId}/backups/${b.id}/preview`) });
  const restore = useMutation({
    mutationFn: () => api.post<{ rolesCreated: number; channelsCreated: number; modulesRestored: number; errors: string[] }>(`/guilds/${guildId}/backups/${b.id}/restore`, { structure, modules, confirm: confirmText }),
    onSuccess: (r) => {
      toast.success(`Wiederhergestellt: ${r.rolesCreated} Rollen, ${r.channelsCreated} Kanäle, ${r.modulesRestored} Module`);
      if (r.errors.length) toast.error(`${r.errors.length} Fehler – z. B. ${r.errors[0]}`);
      onClose();
    },
    onError: toast.error,
  });
  const p = preview.data;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Wiederherstellen: ${b.name}`}
      description={dateTime(b.createdAt)}
      footer={<><Button variant="ghost" onClick={onClose}>Abbrechen</Button><Button variant="primary" icon={RotateCcw} disabled={!isOwner || confirmText !== 'WIEDERHERSTELLEN' || (!structure && !modules)} loading={restore.isPending} onClick={() => restore.mutate()}>Wiederherstellen</Button></>}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-4 py-3 text-sm text-emerald-200">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />Sichere Wiederherstellung: Es wird nur angelegt, was fehlt. Nichts wird gelöscht oder überschrieben – bestehende Rollen und Kanäle bleiben unangetastet.
        </div>
        <Switch label="Fehlende Rollen und Kanäle anlegen" description="Inklusive Kategorien, Themen und Berechtigungen" checked={structure} onChange={setStructure} />
        {structure && (
          <div className="rounded-xl border border-line/70 p-4 text-sm">
            {preview.isLoading ? (
              <LoadingBlock compact />
            ) : p ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1 font-medium">Rollen anlegen: {p.createRoles.length}</div>
                  <div className="max-h-32 overflow-y-auto text-xs text-fg-muted">{p.createRoles.join(', ') || 'keine – alle vorhanden'}</div>
                  <div className="mt-1 text-xs text-fg-subtle">{p.existingRoles} bereits vorhanden</div>
                </div>
                <div>
                  <div className="mb-1 font-medium">Kanäle anlegen: {p.createChannels.length}</div>
                  <div className="max-h-32 overflow-y-auto text-xs text-fg-muted">{p.createChannels.map((c) => (c.parent ? `${c.parent} › ${c.name}` : c.name)).join(', ') || 'keine – alle vorhanden'}</div>
                  <div className="mt-1 text-xs text-fg-subtle">{p.existingChannels} bereits vorhanden</div>
                </div>
              </div>
            ) : (
              <ErrorState error={preview.error} />
            )}
          </div>
        )}
        <Switch label="Modul-Einstellungen zurücksetzen" description="Alle Dashboard-Einstellungen auf den Stand des Backups (überschreibt die aktuellen Einstellungen)" checked={modules} onChange={setModules} />
        {!isOwner && <div className="flex items-center gap-2 text-sm text-amber-300"><AlertTriangle className="h-4 w-4" />Nur der Server-Besitzer kann wiederherstellen.</div>}
        <Field label="Zur Bestätigung WIEDERHERSTELLEN eintippen"><Input value={confirmText} onChange={(e) => setConfirmText(e.target.value.toUpperCase())} placeholder="WIEDERHERSTELLEN" /></Field>
      </div>
    </Modal>
  );
}

function SettingsCard() {
  const m = useModuleConfig('backup');
  if (m.isLoading || !m.config) return null;
  return (
    <div className="space-y-4">
      <ModuleToggle name="Server-Backup" enabled={m.enabled} onChange={m.setEnabled} saving={m.saving} />
      <Card>
        <CardHeader title="Automatische Backups" icon={Settings2} />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Alle" hint="0 = keine automatischen Backups"><NumberInput value={m.config.autoDays} min={0} max={90} suffix="Tage" onChange={(v) => m.update((c) => void (c.autoDays = v))} /></Field>
          <Field label="Automatische Backups behalten"><NumberInput value={m.config.keep} min={1} max={30} onChange={(v) => m.update((c) => void (c.keep = v))} /></Field>
        </div>
      </Card>
      <SaveBar dirty={m.dirty} saving={m.saving} onSave={m.save} onReset={m.reset} />
    </div>
  );
}

export default function BackupsPage() {
  const guildId = useGuildId();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const list = useQuery({ queryKey: ['backups', guildId], queryFn: () => api.get<Backup[]>(`/guilds/${guildId}/backups`) });
  useLive(['backup.created', 'backup.restored'], () => void list.refetch());
  const create = useMutation({ mutationFn: () => api.post(`/guilds/${guildId}/backups`, { name: name || undefined }), onSuccess: () => (toast.success('Backup erstellt'), setName(''), void qc.invalidateQueries({ queryKey: ['backups'] })), onError: toast.error });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/guilds/${guildId}/backups/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['backups'] }), onError: toast.error });
  const download = async (b: Backup) => {
    try {
      const data = await api.get<unknown>(`/guilds/${guildId}/backups/${b.id}/download`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-${b.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <>
      <PageHeader title="Server-Backup" description="Rollen, Kanäle, Berechtigungen und alle Einstellungen sichern – falls mal etwas schiefgeht" icon={DatabaseBackup} />
      <div className="space-y-6">
        <Card>
          <div className="flex flex-wrap items-end gap-3 p-5">
            <Field label="Neues Backup" className="min-w-60 flex-1"><Input value={name} maxLength={100} placeholder="Name (optional), z. B. Vor dem Umbau" onChange={(e) => setName(e.target.value)} /></Field>
            <Button variant="primary" icon={Plus} loading={create.isPending} onClick={() => create.mutate()}>Jetzt sichern</Button>
          </div>
        </Card>
        {list.isLoading ? (
          <LoadingBlock />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <Card><EmptyState icon={DatabaseBackup} title="Noch keine Backups" description="Erstelle das erste Backup – automatische Backups laufen standardmäßig jede Woche." /></Card>
        ) : (
          <Card>
            <CardHeader title="Backups" description={`${list.data.length} gespeichert`} icon={History} />
            <div className="divide-y divide-line/60">
              {list.data.map((b, i) => (
                <motion.div key={b.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.02 }} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <DatabaseBackup className="h-5 w-5 text-brand-300" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">{b.name}{b.auto && <Badge>automatisch</Badge>}</div>
                    <div className="text-xs text-fg-muted">{relative(b.createdAt)} · {b.stats.roles ?? 0} Rollen · {b.stats.channels ?? 0} Kanäle · {b.stats.modules ?? 0} Module · {kb(b.sizeBytes)}</div>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" icon={RotateCcw} onClick={() => setRestoring(b)}>Wiederherstellen</Button>
                    <Button size="sm" variant="ghost" icon={Download} onClick={() => void download(b)} />
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => (await confirm({ title: 'Backup löschen?', danger: true, confirmLabel: 'Löschen' })) && del.mutate(b.id)} />
                  </div>
                </motion.div>
              ))}
            </div>
          </Card>
        )}
        <SettingsCard />
      </div>
      {restoring && <RestoreModal b={restoring} onClose={() => setRestoring(null)} />}
    </>
  );
}
