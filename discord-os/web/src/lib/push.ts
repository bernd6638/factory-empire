import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { isIOS, isStandalone, serviceWorker } from './pwa';

/**
 * Push-Benachrichtigungen (Desktop und Handy). Funktionieren auch, wenn das Dashboard geschlossen ist.
 * Fallback ohne Push: Browser-Benachrichtigung, solange das Dashboard (im Hintergrund) offen ist.
 */

export interface PushInfo {
  publicKey: string;
  kinds: Record<string, { label: string; description: string }>;
  defaultKinds: string[];
  subscription: { active: boolean; kinds: string[]; guilds: number; service?: string; lastSentAt?: string | null; failures?: number } | null;
}

const LOCAL_KEY = 'dos:desktop-notify';

export function pushSupport(): 'ok' | 'ios-install' | 'insecure' | 'unsupported' {
  if (!window.isSecureContext) return 'insecure';
  if (isIOS() && !isStandalone()) return 'ios-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return 'ok';
}

export function localNotifyEnabled(): boolean {
  try {
    return localStorage.getItem(LOCAL_KEY) === '1' && 'Notification' in window && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

function setLocalNotify(on: boolean) {
  try {
    if (on) localStorage.setItem(LOCAL_KEY, '1');
    else localStorage.removeItem(LOCAL_KEY);
  } catch {
    /* ohne Speicher */
  }
}

function keyToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null;
  const reg = await serviceWorker();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Beim Öffnen des Dashboards den Zugriff des Geräts bestätigen (sonst endet Push nach 14 Tagen). */
export async function refreshPush(guildId: string) {
  const sub = await currentSubscription().catch(() => null);
  if (sub) await api.post(`/guilds/${guildId}/push/refresh`, { endpoint: sub.endpoint }).catch(() => undefined);
}

/** Zeigt eine Benachrichtigung direkt aus dem offenen Dashboard (Fallback ohne Push). */
export async function showLocalNotification(title: string, body: string, url: string) {
  if (!localNotifyEnabled()) return;
  const reg = await serviceWorker();
  const opts = { body, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url } };
  if (reg) await reg.showNotification(title, opts).catch(() => undefined);
  else new Notification(title, opts);
}

export function usePush(guildId: string) {
  const [info, setInfo] = useState<PushInfo | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState(localNotifyEnabled());
  const support = pushSupport();

  const load = useCallback(async () => {
    const sub = await currentSubscription().catch(() => null);
    setEndpoint(sub?.endpoint ?? null);
    const res = await api.get<PushInfo>(`/guilds/${guildId}/push${sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ''}`).catch(() => null);
    setInfo(res);
  }, [guildId]);

  useEffect(() => {
    void load();
  }, [load]);

  const permission: NotificationPermission | 'unsupported' = 'Notification' in window ? Notification.permission : 'unsupported';

  const enable = async (kinds: string[]) => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Benachrichtigungen wurden im Browser blockiert. Erlaube sie über das Schloss-Symbol links neben der Adresse.');
      if (support === 'ok') {
        // Push wird unterstützt → Fehler anzeigen statt still auf den eingeschränkten Modus auszuweichen
        if (!info) throw new Error('Die Push-Einstellungen konnten nicht geladen werden. Für Benachrichtigungen brauchst du mindestens Moderator-Rechte.');
        const reg = await serviceWorker();
        if (!reg) throw new Error('Der Service Worker konnte nicht gestartet werden. Lade die Seite neu und versuche es nochmal.');
        await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        // Abo mit altem Schlüssel (z. B. nach Neuinstallation) erneuern
        const key = keyToBytes(info.publicKey);
        const current = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
        if (sub && current && (current.length !== key.length || current.some((b, i) => b !== key[i]))) {
          await sub.unsubscribe().catch(() => undefined);
          sub = null;
        }
        try {
          sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        } catch (err) {
          throw new Error(`Das Gerät hat die Anmeldung für Push abgelehnt (${(err as Error)?.message ?? err}). Auf dem iPhone: App vom Home-Bildschirm öffnen, nicht in Safari.`);
        }
        await api.post(`/guilds/${guildId}/push/subscribe`, { subscription: sub.toJSON(), kinds });
        setLocalNotify(false);
        setLocal(false);
        await load();
        return 'push' as const;
      }
      setLocalNotify(true);
      setLocal(true);
      return 'local' as const;
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      setLocalNotify(false);
      setLocal(false);
      if (endpoint) {
        await api.post(`/guilds/${guildId}/push/unsubscribe`, { endpoint });
        const remaining = info?.subscription ? info.subscription.guilds - 1 : 0;
        if (remaining <= 0) await (await currentSubscription())?.unsubscribe().catch(() => undefined);
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    if (endpoint && info?.subscription?.active) return api.post(`/guilds/${guildId}/push/test`, { endpoint });
    await showLocalNotification('🔔 Test-Benachrichtigung', 'So sehen Benachrichtigungen von Discord OS aus.', `/guild/${guildId}`);
  };

  return {
    support,
    permission,
    info,
    busy,
    pushActive: !!info?.subscription?.active,
    localActive: local,
    activeKinds: info?.subscription?.kinds ?? info?.defaultKinds ?? [],
    enable,
    disable,
    test,
    reload: load,
  };
}
