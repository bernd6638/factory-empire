import webpush from 'web-push';
import { prisma } from '../shared/prisma';
import { env } from '../shared/env';
import { childLogger } from '../shared/logger';
import { NOTICE_EVENT_TYPES, toNotice, type NoticeData } from '../shared/notices';
import type { LiveEvent } from '../shared/bus';
import { apiBus } from './bus';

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
  const subject = e.PUBLIC_URL.startsWith('https://') ? e.PUBLIC_URL : 'mailto:discord-os@localhost';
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

/** Sendet an ein Gerät. Abgelaufene Abos werden entfernt. */
export async function sendTo(sub: Sub, payload: PushPayload): Promise<boolean> {
  await vapidKeys();
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: payload.kind === 'raid' ? 'high' : 'normal', timeout: 10_000 });
    await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSentAt: new Date(), failures: 0 } }).catch(() => undefined);
    return true;
  } catch (err: any) {
    const status = Number(err?.statusCode ?? 0);
    if (status === 404 || status === 410) await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    else {
      const row = await prisma.pushSubscription.update({ where: { id: sub.id }, data: { failures: { increment: 1 } } }).catch(() => null);
      if (row && row.failures >= 10) await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    }
    log.debug({ status, err: err?.message }, 'Push fehlgeschlagen');
    return false;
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

/** Drosselung pro Gerät und Art, damit z. B. Auto-Mod-Wellen das Handy nicht fluten. */
const lastSent = new Map<string, number>();
const THROTTLE_MS: Record<string, number> = { automod: 60_000, mod: 5_000 };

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
    if (wait && at - (lastSent.get(key) ?? 0) < wait) continue;
    lastSent.set(key, at);
    if (await sendTo(s, payload)) sent++;
  }
  if (lastSent.size > 10_000) lastSent.clear();
  return sent;
}

/** Leitet relevante Live-Ereignisse als Push weiter. */
export function startPushDispatcher() {
  const types = new Set<string>(NOTICE_EVENT_TYPES);
  void apiBus().onEvent((ev: LiveEvent) => {
    if (!ev.guildId || !types.has(ev.type)) return;
    const notice = toNotice(ev.type, ev.data);
    if (!notice) return;
    dispatch(ev.guildId, notice, ev.ts).catch((err) => log.warn({ err: err?.message }, 'Push-Versand fehlgeschlagen'));
  });
}
