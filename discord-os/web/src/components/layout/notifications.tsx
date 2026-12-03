import { AnimatePresence, motion } from 'framer-motion';
import { AlertOctagon, Bell, BellRing, CheckCheck, Cog, FileText, Gavel, Gift, Heart, Lightbulb, Mic, Rss, ScrollText, Settings2, ShieldAlert, Smartphone, Ticket, UserPlus, Vote, Workflow, type LucideIcon } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useNavigate } from 'react-router-dom';
import { NOTICE_EVENT_TYPES, NOTICE_KINDS, toNotice, type NoticeKind } from '@shared/notices';
import { useLive } from '../../lib/live';
import { cn, relative } from '../../lib/format';
import { refreshPush, showLocalNotification, usePush } from '../../lib/push';
import { useInstall } from '../../lib/pwa';
import { useCan, useGuildId } from '../../hooks/guild';
import { Badge, Button, Switch } from '../ui/core';
import { Modal, useToast } from '../ui/overlay';

export interface Notice {
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  at: number;
  link?: string;
  read: boolean;
}

const ICONS: Record<NoticeKind, { icon: LucideIcon; tone: string }> = {
  mod: { icon: Gavel, tone: 'text-amber-300 bg-amber-500/10 ring-amber-500/25' },
  automod: { icon: ShieldAlert, tone: 'text-accent-400 bg-accent-500/10 ring-accent-500/25' },
  raid: { icon: AlertOctagon, tone: 'text-red-300 bg-red-500/10 ring-red-500/25' },
  ticket: { icon: Ticket, tone: 'text-electric-400 bg-electric-500/10 ring-electric-500/25' },
  giveaway: { icon: Gift, tone: 'text-brand-300 bg-brand-500/10 ring-brand-500/25' },
  automation: { icon: Workflow, tone: 'text-red-300 bg-red-500/10 ring-red-500/25' },
  suggestion: { icon: Lightbulb, tone: 'text-amber-300 bg-amber-500/10 ring-amber-500/25' },
  application: { icon: FileText, tone: 'text-emerald-300 bg-emerald-500/10 ring-emerald-500/25' },
  election: { icon: Vote, tone: 'text-brand-300 bg-brand-500/10 ring-brand-500/25' },
  members: { icon: UserPlus, tone: 'text-emerald-300 bg-emerald-500/10 ring-emerald-500/25' },
  community: { icon: Heart, tone: 'text-pink-300 bg-pink-500/10 ring-pink-500/25' },
  voice: { icon: Mic, tone: 'text-electric-400 bg-electric-500/10 ring-electric-500/25' },
  feeds: { icon: Rss, tone: 'text-amber-300 bg-amber-500/10 ring-amber-500/25' },
  system: { icon: Cog, tone: 'text-red-300 bg-red-500/10 ring-red-500/25' },
  log: { icon: ScrollText, tone: 'text-fg-muted bg-white/5 ring-white/10' },
};

interface Ctx {
  notices: Notice[];
  unread: number;
  markAllRead: () => void;
  clear: () => void;
}
const NoticeCtx = createContext<Ctx>({ notices: [], unread: 0, markAllRead: () => undefined, clear: () => undefined });

/** Sammelt Benachrichtigungen pro Server (im Browser gespeichert, max. 50). */
export function NotificationProvider({ children }: { children: ReactNode }) {
  const guildId = useGuildId();
  const canMod = useCan('MODERATOR');
  const readKey = `dos:notices-read:${guildId}`;
  const clearKey = `dos:notices-cleared:${guildId}`;
  const load = (k: string) => {
    try {
      return Number(localStorage.getItem(k) ?? 0);
    } catch {
      return 0;
    }
  };
  const save = (k: string, v: number) => {
    try {
      localStorage.setItem(k, String(v));
    } catch {
      /* Speicher nicht verfügbar */
    }
  };
  const [readAt, setReadAt] = useState(0);
  const [clearedAt, setClearedAt] = useState(0);
  const [live, setLive] = useState<Notice[]>([]);
  useEffect(() => {
    setReadAt(load(readKey));
    setClearedAt(load(clearKey));
    setLive([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId]);

  // Verlauf vom Server: enthält auch alles, was passiert ist, während das Dashboard zu war
  const { data: stored } = useQuery({
    queryKey: ['notice-history', guildId],
    queryFn: () => api.get<Omit<Notice, 'read'>[]>(`/guilds/${guildId}/push/history`),
    enabled: !!guildId && canMod,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });

  // Zugriff dieses Geräts für Push bestätigen (läuft sonst nach 14 Tagen aus)
  useEffect(() => {
    if (guildId) void refreshPush(guildId);
  }, [guildId]);
  useLive([...NOTICE_EVENT_TYPES], (ev) => {
    if (ev.guildId !== guildId) return;
    const n = toNotice(ev.type, ev.data);
    if (!n) return;
    // Ohne Push (eingeschränkter Modus): Browser-Benachrichtigung direkt aus dem offenen Dashboard
    void showLocalNotification(n.title, n.body, `/guild/${guildId}/${n.link ?? ''}`);
    setLive((prev) => [{ ...n, at: ev.ts, id: `live-${ev.ts}-${Math.random().toString(36).slice(2, 7)}`, read: false }, ...prev].slice(0, 100));
  });

  const notices = useMemo(() => {
    const all = [...live, ...(stored ?? []).map((n) => ({ ...n, read: false }))];
    // Live-Meldung und gespeicherte Meldung desselben Ereignisses nur einmal zeigen
    const seen = new Set<string>();
    return all
      .filter((n) => n.at > clearedAt)
      .sort((x, y) => y.at - x.at)
      .filter((n) => {
        const k = `${n.at}|${n.title}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 100)
      .map((n) => ({ ...n, read: n.at <= readAt }));
  }, [live, stored, clearedAt, readAt]);

  const markAllRead = () => {
    const now = Date.now();
    setReadAt(now);
    save(readKey, now);
  };
  const clear = () => {
    const now = Date.now();
    setClearedAt(now);
    setReadAt(now);
    save(clearKey, now);
    save(readKey, now);
  };
  return <NoticeCtx.Provider value={{ notices, unread: notices.filter((n) => !n.read).length, markAllRead, clear }}>{children}</NoticeCtx.Provider>;
}

export function useNotices() {
  return useContext(NoticeCtx);
}

/** Einstellungen für Desktop-/Handy-Benachrichtigungen dieses Geräts. */
export function NotificationSettings({ onClose }: { onClose: () => void }) {
  const guildId = useGuildId();
  const toast = useToast();
  const push = usePush(guildId);
  const install = useInstall();
  const [kinds, setKinds] = useState<string[] | null>(null);
  const selected = kinds ?? push.activeKinds;
  const active = push.pushActive || push.localActive;
  const toggleKind = (k: string) => setKinds(selected.includes(k) ? selected.filter((x) => x !== k) : [...selected, k]);

  const enable = async () => {
    try {
      const mode = await push.enable(selected.length ? selected : push.info?.defaultKinds ?? []);
      toast.success(mode === 'push' ? 'Benachrichtigungen aktiv – auch wenn das Dashboard geschlossen ist' : 'Benachrichtigungen aktiv, solange das Dashboard (auch im Hintergrund) offen ist');
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <Modal open onClose={onClose} title="Benachrichtigungen auf diesem Gerät" description="Desktop (Windows, Mac) und Handy – für Raids, Tickets, Bewerbungen und mehr">
      <div className="space-y-5">
        {push.support === 'ios-install' ? (
          <div className="flex items-start gap-3 rounded-xl border border-brand-500/30 bg-brand-500/[0.07] px-4 py-3 text-sm">
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-brand-300" />
            <div>Auf dem iPhone funktionieren Benachrichtigungen nur in der installierten App: Tippe in Safari auf <b>Teilen</b> → <b>Zum Home-Bildschirm</b>, öffne Discord OS dort und komm hierher zurück.</div>
          </div>
        ) : push.support === 'insecure' ? (
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3 text-sm text-amber-200">Benachrichtigungen brauchen eine sichere Verbindung (https). Öffne das Dashboard über deine Tailscale-Adresse (https://…ts.net).</div>
        ) : push.permission === 'denied' ? (
          <div className="rounded-xl border border-red-500/25 bg-red-500/5 px-4 py-3 text-sm text-red-200">Der Browser blockiert Benachrichtigungen für diese Seite. Klicke links neben der Adresse auf das Schloss-Symbol → Benachrichtigungen → <b>Zulassen</b>, und lade die Seite neu.</div>
        ) : null}

        <div className="flex items-center justify-between gap-4 rounded-xl border border-line/70 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className={cn('rounded-lg p-2 ring-1', active ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25' : 'bg-panel-3 text-fg-subtle ring-line')}><BellRing className="h-5 w-5" /></div>
            <div>
              <div className="text-sm font-medium">{push.pushActive ? 'Aktiv – auch wenn das Dashboard zu ist' : push.localActive ? 'Aktiv, solange das Dashboard offen ist' : 'Aus'}</div>
              <div className="text-xs text-fg-subtle">{push.pushActive ? `Für ${push.info?.subscription?.guilds ?? 1} Server auf diesem Gerät` : 'Gilt nur für diesen Browser bzw. dieses Handy'}</div>
            </div>
          </div>
          {active ? (
            <Button size="sm" variant="ghost" loading={push.busy} onClick={() => void push.disable()}>Ausschalten</Button>
          ) : (
            <Button size="sm" variant="primary" loading={push.busy} disabled={push.support === 'ios-install' || push.support === 'insecure' || push.permission === 'denied'} onClick={() => void enable()}>Einschalten</Button>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-sm font-medium">Worüber möchtest du benachrichtigt werden?</div>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setKinds(Object.keys(NOTICE_KINDS))}>Alle</Button>
              <Button size="sm" variant="ghost" onClick={() => setKinds([])}>Keine</Button>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(NOTICE_KINDS).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line/70 px-3 py-2">
                <Switch label={v.label} description={v.description} checked={selected.includes(k)} onChange={() => toggleKind(k)} />
              </div>
            ))}
          </div>
          {push.pushActive && kinds !== null && (
            <Button className="mt-3" size="sm" variant="primary" loading={push.busy} onClick={() => void enable().then(() => setKinds(null))}>Auswahl speichern</Button>
          )}
        </div>

        {push.pushActive && push.info?.subscription && (
          <div className="rounded-xl border border-line/70 px-3 py-2 text-xs text-fg-subtle">
            Push-Dienst: <span className="text-fg-muted">{push.info.subscription.service?.includes('apple') ? 'Apple' : push.info.subscription.service?.includes('google') ? 'Google' : push.info.subscription.service?.includes('mozilla') ? 'Mozilla' : push.info.subscription.service}</span>
            {' · '}zuletzt zugestellt: <span className="text-fg-muted">{push.info.subscription.lastSentAt ? relative(new Date(push.info.subscription.lastSentAt)) : 'noch nie'}</span>
            {(push.info.subscription.failures ?? 0) > 0 && <span className="text-amber-300"> · {push.info.subscription.failures} Fehler</span>}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <Button size="sm" disabled={!active} onClick={() => push.test().then(() => (toast.success('Test gesendet – die Benachrichtigung sollte gleich erscheinen'), void push.reload())).catch(toast.error)}>Test senden</Button>
          {install.state === 'prompt' && <Button size="sm" variant="ghost" icon={Smartphone} onClick={() => void install.install()}>Als App installieren</Button>}
          {install.state === 'installed' && <Badge color="green">Als App installiert</Badge>}
        </div>
      </div>
    </Modal>
  );
}

export function NotificationBell() {
  const { notices, unread, markAllRead, clear } = useNotices();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const canMod = useCan('MODERATOR');
  const push = usePush(useGuildId());
  const notifyOff = canMod && !push.pushActive && !push.localActive && push.support !== 'unsupported';
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const guildId = useGuildId();
  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-xl border border-line bg-panel-2/70 p-2.5 text-fg-muted transition hover:border-line-strong hover:text-fg" aria-label="Benachrichtigungen">
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-accent-500 px-1 text-[10px] font-bold text-white shadow-glow">{unread > 9 ? '9+' : unread}</span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.15 }} className="card fixed inset-x-2 top-[calc(env(safe-area-inset-top)+3.75rem)] z-50 overflow-hidden bg-panel shadow-2xl sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-[380px]">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div className="font-semibold">Benachrichtigungen</div>
              <div className="flex gap-1">
                <button onClick={markAllRead} className="rounded-lg p-1.5 text-fg-subtle hover:bg-panel-3 hover:text-fg" title="Alle als gelesen markieren">
                  <CheckCheck className="h-4 w-4" />
                </button>
                <button onClick={clear} className="rounded-lg px-2 py-1 text-xs text-fg-subtle hover:bg-panel-3 hover:text-fg">
                  Leeren
                </button>
                {canMod && (
                  <button onClick={() => (setOpen(false), setSettings(true))} className="rounded-lg p-1.5 text-fg-subtle hover:bg-panel-3 hover:text-fg" title="Benachrichtigungen auf diesem Gerät">
                    <Settings2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
            {notifyOff && (
              <button onClick={() => (setOpen(false), setSettings(true))} className="flex w-full items-center gap-3 border-b border-line bg-brand-500/[0.06] px-4 py-2.5 text-left text-sm hover:bg-brand-500/[0.1]">
                <BellRing className="h-4 w-4 shrink-0 text-brand-300" />
                <span className="flex-1">Benachrichtigungen auf dem Desktop / Handy aktivieren</span>
              </button>
            )}
            <div className="max-h-[min(420px,calc(100dvh-env(safe-area-inset-top)-12rem))] overflow-y-auto overscroll-contain">
              {notices.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-fg-subtle">
                  <Bell className="mx-auto mb-3 h-8 w-8 opacity-40" />
                  Keine Benachrichtigungen. Jede Aktion des Bots erscheint hier live.
                </div>
              ) : (
                notices.map((n) => {
                  const I = ICONS[n.kind];
                  return (
                    <button
                      key={n.id}
                      onClick={() => {
                        setOpen(false);
                        markAllRead();
                        if (n.link) navigate(`/guild/${guildId}/${n.link}`);
                      }}
                      className={cn('flex w-full items-start gap-3 border-b border-line/50 px-4 py-3 text-left transition hover:bg-white/[0.03]', !n.read && 'bg-brand-500/[0.05]')}
                    >
                      <div className={cn('mt-0.5 rounded-lg p-2 ring-1', I.tone)}>
                        <I.icon className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          {n.title}
                          {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-brand-400" />}
                        </div>
                        <div className="truncate text-xs text-fg-muted">{n.body}</div>
                        <div className="mt-0.5 text-[11px] text-fg-subtle">{relative(new Date(n.at))}</div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {settings && <NotificationSettings onClose={() => (setSettings(false), void push.reload())} />}
    </div>
  );
}
