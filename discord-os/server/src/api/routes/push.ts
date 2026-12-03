import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { NOTICE_KIND_KEYS, NOTICE_KINDS, DEFAULT_PUSH_KINDS } from '../../shared/notices';
import { guildAccess } from '../access';
import { HttpError, validate } from '../http';
import { history, sendDetailed, vapidKeys } from '../push';

/** Push-Benachrichtigungen für dieses Gerät und diesen Server (ab Moderator). */
export const pushRouter = Router({ mergeParams: true });

const endpoint = z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'Ungültiger Push-Endpunkt');
const kinds = z.array(z.enum(NOTICE_KIND_KEYS as [string, ...string[]])).max(NOTICE_KIND_KEYS.length);

async function own(userId: string, ep: string) {
  const sub = await prisma.pushSubscription.findUnique({ where: { endpoint: ep } });
  return sub && sub.userId === userId ? sub : null;
}

pushRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  const ep = typeof req.query.endpoint === 'string' ? req.query.endpoint : null;
  const sub = ep ? await own(req.session.user!.id, ep) : null;
  res.json({
    publicKey: (await vapidKeys()).publicKey,
    kinds: NOTICE_KINDS,
    defaultKinds: DEFAULT_PUSH_KINDS,
    subscription: sub ? { active: sub.guildIds.includes(req.guildId!), kinds: sub.kinds.length ? sub.kinds : NOTICE_KIND_KEYS, guilds: sub.guildIds.length, service: new URL(sub.endpoint).hostname, lastSentAt: sub.lastSentAt, failures: sub.failures } : null,
  });
});

pushRouter.post('/subscribe', guildAccess('MODERATOR'), async (req, res) => {
  const body = validate(z.object({ subscription: z.object({ endpoint, keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }) }), kinds: kinds.default(() => [...DEFAULT_PUSH_KINDS]) }), req.body);
  const userId = req.session.user!.id;
  const existing = await prisma.pushSubscription.findUnique({ where: { endpoint: body.subscription.endpoint } });
  // Ein Gerät, das vorher jemand anderem gehörte, startet ohne dessen Server
  const guildIds = existing && existing.userId === userId ? [...new Set([...existing.guildIds, req.guildId!])] : [req.guildId!];
  // Alles ausgewählt → leer speichern, dann gelten auch künftige neue Arten automatisch
  if (NOTICE_KIND_KEYS.every((k) => body.kinds.includes(k))) body.kinds = [];
  const sub = await prisma.pushSubscription.upsert({
    where: { endpoint: body.subscription.endpoint },
    create: { userId, endpoint: body.subscription.endpoint, p256dh: body.subscription.keys.p256dh, auth: body.subscription.keys.auth, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200), guildIds, kinds: body.kinds },
    update: { userId, p256dh: body.subscription.keys.p256dh, auth: body.subscription.keys.auth, guildIds, kinds: body.kinds, verifiedAt: new Date(), failures: 0 },
  });
  res.status(201).json({ active: true, kinds: sub.kinds.length ? sub.kinds : NOTICE_KIND_KEYS, guilds: sub.guildIds.length });
});

/** Beim Öffnen des Dashboards: Zugriff bestätigen, damit das Gerät weiter Benachrichtigungen bekommt. */
pushRouter.post('/refresh', guildAccess('MODERATOR'), async (req, res) => {
  const body = validate(z.object({ endpoint }), req.body);
  const sub = await own(req.session.user!.id, body.endpoint);
  if (sub?.guildIds.includes(req.guildId!)) await prisma.pushSubscription.update({ where: { id: sub.id }, data: { verifiedAt: new Date() } });
  res.json({ ok: true, active: !!sub?.guildIds.includes(req.guildId!) });
});

pushRouter.post('/unsubscribe', guildAccess('VIEWER'), async (req, res) => {
  const body = validate(z.object({ endpoint, all: z.boolean().default(false) }), req.body);
  const sub = await own(req.session.user!.id, body.endpoint);
  if (sub) {
    const guildIds = body.all ? [] : sub.guildIds.filter((g) => g !== req.guildId);
    if (guildIds.length) await prisma.pushSubscription.update({ where: { id: sub.id }, data: { guildIds } });
    else await prisma.pushSubscription.delete({ where: { id: sub.id } });
  }
  res.json({ ok: true });
});

pushRouter.post('/test', guildAccess('MODERATOR'), async (req, res) => {
  const body = validate(z.object({ endpoint }), req.body);
  const sub = await own(req.session.user!.id, body.endpoint);
  if (!sub) throw new HttpError(404, 'Dieses Gerät ist nicht angemeldet.', 'NOT_FOUND');
  const r = await sendDetailed(sub, { title: '🔔 Test-Benachrichtigung', body: 'Push funktioniert! Ab jetzt bekommst du jede Aktion des Bots mit.', url: `/guild/${req.guildId}`, tag: `test:${Date.now()}`, kind: 'test', guildId: req.guildId!, guildName: null });
  if (!r.ok) throw new HttpError(502, r.error ?? 'Der Push-Dienst hat die Nachricht abgelehnt.', 'PUSH_FAILED');
  res.json({ ok: true, service: new URL(sub.endpoint).hostname });
});

/** Verlauf der letzten Benachrichtigungen dieses Servers (für die Glocke). */
pushRouter.get('/history', guildAccess('MODERATOR'), async (req, res) => {
  res.json(await history(req.guildId!));
});
