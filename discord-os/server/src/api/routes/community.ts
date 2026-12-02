import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/prisma';
import { snowflake } from '../../shared/modules';
import { rolePanelInputSchema } from '../../shared/community';
import { guildAccess } from '../access';
import { apiBus } from '../bus';
import { HttpError, intParam, validate } from '../http';
import { userAvatarUrl } from '../discord';

// ─────────────────────────── Reaktionsrollen ───────────────────────────

export const rolePanelsRouter = Router({ mergeParams: true });

async function loadPanel(guildId: string, id: number) {
  const p = await prisma.rolePanel.findFirst({ where: { id, guildId } });
  if (!p) throw new HttpError(404, 'Rollen-Panel nicht gefunden', 'NOT_FOUND');
  return p;
}

rolePanelsRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  res.json(await prisma.rolePanel.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'asc' } }));
});

rolePanelsRouter.post('/', guildAccess('ADMIN'), async (req, res) => {
  const input = validate(rolePanelInputSchema, req.body);
  if (await prisma.rolePanel.count({ where: { guildId: req.guildId! } }) >= 25) throw new HttpError(400, 'Maximal 25 Rollen-Panels.', 'LIMIT');
  const p = await prisma.rolePanel.create({ data: { guildId: req.guildId!, ...input, description: input.description || null, roles: input.roles as Prisma.InputJsonValue } });
  try {
    res.status(201).json(await apiBus().call('reactionroles.publish', { guildId: req.guildId, id: p.id }, 20_000));
  } catch (err) {
    await prisma.rolePanel.delete({ where: { id: p.id } }).catch(() => undefined);
    throw err;
  }
});

rolePanelsRouter.put('/:id', guildAccess('ADMIN'), async (req, res) => {
  const p = await loadPanel(req.guildId!, intParam(req.params.id));
  const input = validate(rolePanelInputSchema, req.body);
  const moved = input.channelId !== p.channelId;
  if (moved) await apiBus().call('reactionroles.unpublish', { guildId: req.guildId, id: p.id }).catch(() => undefined);
  await prisma.rolePanel.update({ where: { id: p.id }, data: { ...input, description: input.description || null, roles: input.roles as Prisma.InputJsonValue, messageId: moved ? null : p.messageId } });
  res.json(await apiBus().call('reactionroles.publish', { guildId: req.guildId, id: p.id }, 20_000));
});

rolePanelsRouter.post('/:id/publish', guildAccess('ADMIN'), async (req, res) => {
  const p = await loadPanel(req.guildId!, intParam(req.params.id));
  res.json(await apiBus().call('reactionroles.publish', { guildId: req.guildId, id: p.id }, 20_000));
});

rolePanelsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  const p = await loadPanel(req.guildId!, intParam(req.params.id));
  await apiBus().call('reactionroles.unpublish', { guildId: req.guildId, id: p.id }).catch(() => undefined);
  await prisma.rolePanel.delete({ where: { id: p.id } });
  res.json({ ok: true });
});

// ─────────────────────────── Community-Werkzeuge ───────────────────────────

export const communityRouter = Router({ mergeParams: true });

communityRouter.get('/verification', guildAccess('MODERATOR'), async (req, res) => {
  res.json(await apiBus().call('verification.status', { guildId: req.guildId }));
});

communityRouter.post('/verification/publish', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('verification.publish', { guildId: req.guildId }, 20_000));
});

communityRouter.get('/starboard', guildAccess('VIEWER'), async (req, res) => {
  const [top, total, authors] = await Promise.all([
    prisma.starboardEntry.findMany({ where: { guildId: req.guildId!, starboardMessageId: { not: null } }, orderBy: [{ stars: 'desc' }, { createdAt: 'desc' }], take: 15 }),
    prisma.starboardEntry.count({ where: { guildId: req.guildId!, starboardMessageId: { not: null } } }),
    prisma.starboardEntry.groupBy({ by: ['authorId'], where: { guildId: req.guildId!, starboardMessageId: { not: null } }, _count: true, _sum: { stars: true }, orderBy: { _sum: { stars: 'desc' } }, take: 5 }),
  ]);
  const ids = [...new Set([...top.map((t) => t.authorId), ...authors.map((a) => a.authorId)])];
  const rows = ids.length ? await prisma.memberProfile.findMany({ where: { guildId: req.guildId!, userId: { in: ids } }, select: { userId: true, username: true, avatar: true } }) : [];
  const map = new Map(rows.map((r) => [r.userId, r]));
  const who = (id: string) => ({ userId: id, username: map.get(id)?.username ?? id, avatarUrl: userAvatarUrl(id, map.get(id)?.avatar ?? null) });
  res.json({
    total,
    top: top.map((t) => ({ ...t, author: who(t.authorId), url: `https://discord.com/channels/${t.guildId}/${t.channelId}/${t.messageId}` })),
    authors: authors.map((a) => ({ ...who(a.authorId), posts: a._count, stars: a._sum.stars ?? 0 })),
  });
});

communityRouter.get('/counting', guildAccess('VIEWER'), async (req, res) => {
  const state = await apiBus().call<Record<string, unknown>>('counting.state', { guildId: req.guildId }).catch(async () => {
    const row = await prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId: req.guildId!, moduleKey: 'counting', key: 'state' } } });
    return (row?.value as Record<string, unknown>) ?? { current: 0, highscore: 0, fails: 0, total: 0 };
  });
  const last = typeof state.lastUserId === 'string' ? await prisma.memberProfile.findUnique({ where: { guildId_userId: { guildId: req.guildId!, userId: state.lastUserId } }, select: { username: true } }) : null;
  res.json({ ...state, lastUsername: last?.username ?? null });
});

communityRouter.post('/counting/set', guildAccess('ADMIN'), async (req, res) => {
  const body = validate(z.object({ current: z.number().int().min(0).max(1_000_000_000) }), req.body);
  res.json(await apiBus().call('counting.set', { guildId: req.guildId, current: body.current }));
});

communityRouter.post('/counting/reset-stats', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('counting.resetStats', { guildId: req.guildId }));
});

communityRouter.get('/serverstats/preview', guildAccess('VIEWER'), async (req, res) => {
  res.json(await apiBus().call('serverstats.preview', { guildId: req.guildId }));
});

communityRouter.post('/serverstats/refresh', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('serverstats.refresh', { guildId: req.guildId }, 30_000));
});

communityRouter.post('/serverstats/channels', guildAccess('ADMIN'), async (req, res) => {
  const body = validate(z.object({ template: z.string().min(1).max(100), categoryId: snowflake.nullable().optional() }), req.body);
  res.status(201).json(await apiBus().call('serverstats.create', { guildId: req.guildId, ...body }, 20_000));
});

communityRouter.post('/serverstats/report', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('serverstats.report', { guildId: req.guildId }, 30_000));
});
