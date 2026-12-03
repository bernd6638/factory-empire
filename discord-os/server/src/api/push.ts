import webpush from 'web-push';
import { prisma } from '../shared/prisma';
import { env } from '../shared/env';
import { childLogger } from '../shared/logger';
import { NOTICE_EVENT_TYPES, toNotice, type NoticeData } from '../shared/notices';
import type { LiveEvent } from '../shared/bus';
import { apiBus } from './bus';
import { redis } from '../shared/redis';

const log = childLogger('push');

/** Push nur an Geräte, deren Zugriff in den letzten 14 Tagen beim Öffnen des Dashboards bestätigt wurde. */
export const VERIFY_WINDOW_MS = 14 * 86_400_000;

let keys: { publicKey: string; privateKey: string } | null = null;

/** VAPID-Schlüssel: aus der .env oder einmalig erzeugt und in der Datenbank gespeichert. */
export async function vapidKeys() {
  if (keys) return keys;
  const e = env();
  if (e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY) keys = { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY };
  else {
    const row = await prisma.appSetting.findUnique({ where: { key: 'vapid' } });
    if (row) keys = JSON.parse(row.value) as { publicKey: string; privateKey: string };
    else {
      const generated = webpush.generateVAPIDKeys();
      // Bei gleichzeitigem Start gewinnt der erste Eintrag
      await prisma.appSetting.upsert({ where: { key: 'vapid' }, create: { key: 'vapid', value: JSON.stringify(generated) }, update: {} });
      const saved = await prisma.appSetting.findUnique({ where: { key: 'vapid' } });
      keys = JSON.parse(saved!.value) as { publicKey: string; privateKey: string };
    }
  }
  // Apple verlangt eine gültige https-Adresse oder E-Mail als Absender-Angabe
  const subject = e.VAPID_SUBJECT ?? (e.PUBLIC_URL.startsWith('https://') ? e.PUBLIC_URL : 'mailto:admin@example.com');
  webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
  return keys;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  kind: string;
  guildId: string | null;
  guildName?: string | null;
}

type Sub = { id: number; endpoint: string; p256dh: string; auth: string };

export interface SendResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/** Verständliche Erklärung für Fehler der Push-Dienste (Apple, Google, Mozilla). */
export function explainPushError(status: number | undefined, body: string): string {
  if (status === 404 || status === 410) return 'Das Gerät ist nicht mehr angemeldet (abgelaufen). Bitte Benachrichtigungen auf dem Gerät neu einschalten.';
  if (status === 403 || /BadJwtToken|VapidPkHashMismatch|InvalidProviderToken/i.test(body)) return 'Der Push-Dienst lehnt die Absender-Kennung ab. Bitte auf dem Gerät aus- und wieder einschalten. Hilft das nicht, in der .env VAPID_SUBJECT=mailto:deine@mail.de setzen.';
  if (status === 413) return 'Die Nachricht war zu groß.';
  if (status === 429) return 'Zu viele Nachrichten – der Push-Dienst bremst kurz.';
  if (!status) return `Push-Dienst nicht erreichbar (${body || 'keine Verbindung'}). Hat der Server Internet?`;
  return `Push-Dienst antwortet mit Fehler ${status}${body ? `: ${body.slice(0, 120)}` : ''}`;
}

/** Sendet an ein Gerät. Abgelaufene Abos werden entfernt. */
export async function sendTo(sub: Sub, payload: PushPayload): Promise<boolean> {
  return (await sendDetailed(sub, payload)).ok;
}

export async function sendDetailed(sub: Sub, payload: PushPayload): Promise<SendResult> {
  await vapidKeys();
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 86_400, urgency: 'high', timeout: 10_000 });
    await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSentAt: new Date(), failures: 0 } }).catch(() => undefined);
    return { ok: true };
  } catch (err: any) {
    const status = Number(err?.statusCode ?? 0) || undefined;
    const body = String(err?.body ?? err?.message ?? '').trim();
    if (status === 404 || status === 410) await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    else {
      const row = await prisma.pushSubscription.update({ where: { id: sub.id }, data: { failures: { increment: 1 } } }).catch(() => null);
      if (row && row.failures >= 10) await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    }
    log.warn({ status, body: body.slice(0, 200) }, 'Push fehlgeschlagen');
    return { ok: false, status, error: explainPushError(status, body) };
  }
}

const guildNames = new Map<string, { name: string; at: number }>();
async function guildName(id: string) {
  const hit = guildNames.get(id);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
  const g = await prisma.guild.findUnique({ where: { id }, select: { name: true } });
  guildNames.set(id, { name: g?.name ?? '', at: Date.now() });
  return g?.name ?? '';
}

/**
 * Bündelung pro Gerät und Art: Kommen viele Ereignisse kurz hintereinander (z. B. Auto-Mod-Welle, viele Level-Ups),
 * wird nichts verschluckt, sondern nach Ablauf des Fensters eine Sammelmeldung „+N weitere“ geschickt.
 */
const lastSent = new Map<string, number>();
const pending = new Map<string, { count: number; last: NoticeData; timer: NodeJS.Timeout }>();
export const THROTTLE_MS: Record<string, number> = { automod: 20_000, log: 8_000, community: 8_000, members: 4_000, voice: 5_000, automation: 5_000, mod: 2_000 };

export async function dispatch(guildId: string, notice: NoticeData, at = Date.now()) {
  const subs = await prisma.pushSubscription.findMany({
    where: { guildIds: { has: guildId }, verifiedAt: { gte: new Date(at - VERIFY_WINDOW_MS) }, OR: [{ kinds: { isEmpty: true } }, { kinds: { has: notice.kind } }] },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  if (!subs.length) return 0;
  const name = await guildName(guildId);
  const payload: PushPayload = {
    title: notice.title,
    body: notice.body,
    url: `/guild/${guildId}/${notice.link ?? ''}`,
    tag: `${guildId}:${notice.kind}:${at}`,
    kind: notice.kind,
    guildId,
    guildName: name,
  };
  let sent = 0;
  for (const s of subs) {
    const key = `${s.id}:${notice.kind}`;
    const wait = THROTTLE_MS[notice.kind] ?? 0;
    const since = at - (lastSent.get(key) ?? 0);
    if (wait && since < wait) {
      // Im Bündelungsfenster: merken und später gesammelt schicken
      const p = pending.get(key);
      if (p) {
        p.count++;
        p.last = notice;
      } else {
        const timer = setTimeout(() => {
          const item = pending.get(key);
          pending.delete(key);
          if (!item) return;
          lastSent.set(key, Date.now());
          const title = item.count === 1 ? item.last.title : `${item.last.title} (+${item.count - 1} weitere)`;
          void sendTo(s, { ...payload, title, body: item.last.body, url: `/guild/${guildId}/${item.last.link ?? ''}`, tag: `${guildId}:${notice.kind}:${Date.now()}` });
        }, wait - since);
        timer.unref?.();
        pending.set(key, { count: 1, last: notice, timer });
      }
      continue;
    }
    lastSent.set(key, at);
    if (await sendTo(s, payload)) sent++;
  }
  if (lastSent.size > 10_000) lastSent.clear();
  return sent;
}

/** Für Tests: offene Sammelmeldungen verwerfen. */
export function clearPushQueue() {
  for (const p of pending.values()) clearTimeout(p.timer);
  pending.clear();
  lastSent.clear();
}

/** Verlauf der letzten Benachrichtigungen pro Server (für die Glocke – auch wenn das Dashboard zu war). */
export const HISTORY_SIZE = 100;
const historyKey = (guildId: string) => `dos:notices:${guildId}`;

export interface StoredNotice extends NoticeData {
  id: string;
  at: number;
}

export async function remember(guildId: string, notice: NoticeData, at: number) {
  const item: StoredNotice = { ...notice, id: `${at}-${Math.random().toString(36).slice(2, 8)}`, at };
  const r = redis();
  await r.lpush(historyKey(guildId), JSON.stringify(item));
  await r.ltrim(historyKey(guildId), 0, HISTORY_SIZE - 1);
  await r.expire(historyKey(guildId), 30 * 86_400);
}

export async function history(guildId: string, limit = HISTORY_SIZE): Promise<StoredNotice[]> {
  const rows = await redis().lrange(historyKey(guildId), 0, limit - 1);
  return rows.flatMap((r) => {
    try {
      return [JSON.parse(r) as StoredNotice];
    } catch {
      return [];
    }
  });
}

/** Leitet relevante Live-Ereignisse als Push weiter und speichert sie im Verlauf. */
export function startPushDispatcher() {
  const types = new Set<string>(NOTICE_EVENT_TYPES);
  void apiBus().onEvent((ev: LiveEvent) => {
    if (!ev.guildId || !types.has(ev.type)) return;
    const notice = toNotice(ev.type, ev.data);
    if (!notice) return;
    remember(ev.guildId, notice, ev.ts).catch((err) => log.debug({ err: err?.message }, 'Verlauf nicht gespeichert'));
    dispatch(ev.guildId, notice, ev.ts).catch((err) => log.warn({ err: err?.message }, 'Push-Versand fehlgeschlagen'));
  });
}
