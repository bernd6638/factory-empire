import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/prisma';
import { snowflake } from '../../shared/modules';
import { applicationFormSchema, feedInputSchema, inviteStats, pollInputSchema, suggestionDecisionSchema, taskInputSchema, tallyPoll } from '../../shared/engage';
import { resolveAndCheckFeed } from '../../shared/feedFetch';
import { guildAccess } from '../access';
import { apiBus } from '../bus';
import { HttpError, intParam, pageParams, validate } from '../http';
import { userAvatarUrl } from '../discord';

/** Namen und Avatare aus den gespeicherten Mitgliederprofilen. */
async function people(guildId: string, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = unique.length ? await prisma.memberProfile.findMany({ where: { guildId, userId: { in: unique } }, select: { userId: true, username: true, avatar: true } }) : [];
  const map = new Map(rows.map((r) => [r.userId, r]));
  return (id: string | null | undefined) => (id ? { userId: id, username: map.get(id)?.username ?? id, avatarUrl: userAvatarUrl(id, map.get(id)?.avatar ?? null) } : null);
}

// ─────────────────────────── Vorschläge ───────────────────────────

export const suggestionsRouter = Router({ mergeParams: true });

suggestionsRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  const status = validate(z.enum(['ALL', 'PENDING', 'CONSIDERED', 'APPROVED', 'IMPLEMENTED', 'DENIED']).default('ALL'), req.query.status);
  const sort = validate(z.enum(['new', 'top', 'controversial']).default('new'), req.query.sort);
  const { limit, skip, page } = pageParams(req.query, 30, 100);
  const where: Prisma.SuggestionWhereInput = { guildId: req.guildId!, ...(status !== 'ALL' ? { status } : {}) };
  const orderBy: Prisma.SuggestionOrderByWithRelationInput[] = sort === 'top' ? [{ up: 'desc' }, { createdAt: 'desc' }] : sort === 'controversial' ? [{ down: 'desc' }, { up: 'desc' }] : [{ createdAt: 'desc' }];
  const [items, total, counts] = await Promise.all([
    prisma.suggestion.findMany({ where, orderBy, take: limit, skip }),
    prisma.suggestion.count({ where }),
    prisma.suggestion.groupBy({ by: ['status'], where: { guildId: req.guildId! }, _count: true }),
  ]);
  const who = await people(req.guildId!, items.flatMap((s) => [s.userId, s.reviewerId]));
  res.json({
    items: items.map((s) => ({ ...s, author: who(s.userId), reviewer: who(s.reviewerId), url: s.messageId ? `https://discord.com/channels/${s.guildId}/${s.channelId}/${s.messageId}` : null })),
    total,
    page,
    limit,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
  });
});

suggestionsRouter.post('/:id/decide', guildAccess('MODERATOR'), async (req, res) => {
  const body = validate(suggestionDecisionSchema, req.body);
  res.json(await apiBus().call('suggestion.decide', { guildId: req.guildId, id: intParam(req.params.id), actorId: req.session.user!.id, ...body }, 20_000));
});

suggestionsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('suggestion.delete', { guildId: req.guildId, id: intParam(req.params.id) }, 20_000));
});

// ─────────────────────────── Umfragen ───────────────────────────

export const pollsRouter = Router({ mergeParams: true });

pollsRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  const polls = await prisma.poll.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'desc' }, take: 50, include: { votes: { select: { choices: true } } } });
  res.json(
    polls.map(({ votes, ...p }) => {
      const opts = (p.options as unknown as { label: string; emoji?: string }[]) ?? [];
      return { ...p, tally: tallyPoll(opts.length, votes), url: p.messageId ? `https://discord.com/channels/${p.guildId}/${p.channelId}/${p.messageId}` : null };
    }),
  );
});

pollsRouter.post('/', guildAccess('MODERATOR'), async (req, res) => {
  const input = validate(pollInputSchema, req.body);
  const p = await prisma.poll.create({
    data: {
      guildId: req.guildId!,
      channelId: input.channelId,
      question: input.question,
      options: input.options,
      maxChoices: input.maxChoices,
      anonymous: input.anonymous,
      roleIds: input.roleIds,
      endsAt: input.hours ? new Date(Date.now() + input.hours * 3_600_000) : null,
      createdBy: req.session.user!.id,
      ...(input.ping ? { ping: input.ping } : {}),
    },
  });
  try {
    res.status(201).json(await apiBus().call('poll.publish', { guildId: req.guildId, id: p.id }, 20_000));
  } catch (err) {
    await prisma.poll.delete({ where: { id: p.id } }).catch(() => undefined);
    throw err;
  }
});

pollsRouter.post('/:id/end', guildAccess('MODERATOR'), async (req, res) => {
  res.json(await apiBus().call('poll.end', { guildId: req.guildId, id: intParam(req.params.id) }, 20_000));
});

pollsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  const p = await prisma.poll.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!p) throw new HttpError(404, 'Umfrage nicht gefunden', 'NOT_FOUND');
  await prisma.poll.delete({ where: { id: p.id } });
  res.json({ ok: true });
});

// ─────────────────────────── Reputation ───────────────────────────

export const reputationRouter = Router({ mergeParams: true });

reputationRouter.get('/', guildAccess('VIEWER'), async (req, res) => {
  const guildId = req.guildId!;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [top, recent, givers, total, month] = await Promise.all([
    prisma.memberProfile.findMany({ where: { guildId, rep: { gt: 0 }, inGuild: true }, orderBy: { rep: 'desc' }, take: 25, select: { userId: true, username: true, avatar: true, rep: true } }),
    prisma.reputationLog.findMany({ where: { guildId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.reputationLog.groupBy({ by: ['fromId'], where: { guildId, source: { not: 'admin' }, createdAt: { gte: since } }, _count: true, orderBy: { _count: { fromId: 'desc' } }, take: 5 }),
    prisma.reputationLog.count({ where: { guildId } }),
    prisma.reputationLog.count({ where: { guildId, createdAt: { gte: since } } }),
  ]);
  const who = await people(guildId, [...recent.flatMap((r) => [r.fromId, r.toId]), ...givers.map((g) => g.fromId)]);
  res.json({
    total,
    month,
    top: top.map((t) => ({ userId: t.userId, username: t.username, avatarUrl: userAvatarUrl(t.userId, t.avatar), rep: t.rep })),
    recent: recent.map((r) => ({ ...r, from: who(r.fromId), to: who(r.toId) })),
    givers: givers.map((g) => ({ ...who(g.fromId)!, count: g._count })),
  });
});

reputationRouter.post('/adjust', guildAccess('ADMIN'), async (req, res) => {
  const body = validate(z.object({ userId: snowflake, amount: z.number().int().min(-10000).max(10000), reason: z.string().max(200).optional() }), req.body);
  if (body.amount === 0) throw new HttpError(400, 'Betrag darf nicht 0 sein.', 'VALIDATION');
  res.json(await apiBus().call('reputation.adjust', { guildId: req.guildId, actorId: req.session.user!.id, ...body }));
});

// ─────────────────────────── Einladungen ───────────────────────────

export const invitesRouter = Router({ mergeParams: true });

invitesRouter.get('/', guildAccess('VIEWER'), async (req, res) => {
  const guildId = req.guildId!;
  const [rows, recent, status, totals] = await Promise.all([
    prisma.inviteJoin.findMany({ where: { guildId, inviterId: { not: null } }, select: { inviterId: true, leftAt: true, fake: true } }),
    prisma.inviteJoin.findMany({ where: { guildId }, orderBy: { joinedAt: 'desc' }, take: 30 }),
    apiBus().call<{ canTrack: boolean; cached: number }>('invites.status', { guildId }).catch(() => null),
    prisma.inviteJoin.groupBy({ by: ['fake'], where: { guildId }, _count: true }),
  ]);
  const byInviter = new Map<string, { leftAt: Date | null; fake: boolean }[]>();
  for (const r of rows) byInviter.set(r.inviterId!, [...(byInviter.get(r.inviterId!) ?? []), r]);
  const board = [...byInviter.entries()].map(([id, list]) => ({ id, ...inviteStats(list) })).sort((a, b) => b.net - a.net || b.total - a.total).slice(0, 25);
  const who = await people(guildId, [...board.map((b) => b.id), ...recent.flatMap((r) => [r.userId, r.inviterId])]);
  res.json({
    status,
    total: totals.reduce((a, b) => a + b._count, 0),
    fake: totals.find((t) => t.fake)?._count ?? 0,
    unknown: await prisma.inviteJoin.count({ where: { guildId, inviterId: null } }),
    leaderboard: board.map((b) => ({ ...who(b.id)!, total: b.total, left: b.left, fake: b.fake, net: b.net })),
    recent: recent.map((r) => ({ ...r, user: who(r.userId), inviter: who(r.inviterId) })),
  });
});

// ─────────────────────────── Team-Manager ───────────────────────────

export const staffRouter = Router({ mergeParams: true });

staffRouter.get('/overview', guildAccess('MODERATOR'), async (req, res) => {
  const guildId = req.guildId!;
  const since7 = new Date(Date.now() - 7 * 86_400_000);
  const since30 = new Date(Date.now() - 30 * 86_400_000);
  const [onDuty, week, month, pending, openTasks] = await Promise.all([
    prisma.staffShift.findMany({ where: { guildId, endedAt: null }, orderBy: { startedAt: 'asc' } }),
    prisma.staffShift.groupBy({ by: ['userId'], where: { guildId, startedAt: { gte: since7 } }, _sum: { minutes: true }, _count: true }),
    prisma.staffShift.groupBy({ by: ['userId'], where: { guildId, startedAt: { gte: since30 } }, _sum: { minutes: true }, _count: true }),
    prisma.application.count({ where: { guildId, status: 'PENDING' } }),
    prisma.staffTask.count({ where: { guildId, status: { not: 'DONE' } } }),
  ]);
  const who = await people(guildId, [...onDuty.map((s) => s.userId), ...month.map((m) => m.userId)]);
  const weekMap = new Map(week.map((w) => [w.userId, w._sum.minutes ?? 0]));
  res.json({
    pendingApplications: pending,
    openTasks,
    onDuty: onDuty.map((s) => ({ ...who(s.userId)!, startedAt: s.startedAt })),
    hours: month
      .map((m) => ({ ...who(m.userId)!, monthMinutes: m._sum.minutes ?? 0, weekMinutes: weekMap.get(m.userId) ?? 0, shifts: m._count }))
      .sort((a, b) => b.monthMinutes - a.monthMinutes),
  });
});

staffRouter.post('/shifts/:userId/end', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('staff.endShift', { guildId: req.guildId, userId: validate(snowflake, req.params.userId) }));
});

// Formulare
staffRouter.get('/forms', guildAccess('MODERATOR'), async (req, res) => {
  const forms = await prisma.applicationForm.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { applications: true } } } });
  const pending = await prisma.application.groupBy({ by: ['formId'], where: { guildId: req.guildId!, status: 'PENDING' }, _count: true });
  res.json(forms.map(({ _count, ...f }) => ({ ...f, total: _count.applications, pending: pending.find((p) => p.formId === f.id)?._count ?? 0 })));
});

staffRouter.post('/forms', guildAccess('ADMIN'), async (req, res) => {
  const input = validate(applicationFormSchema, req.body);
  if ((await prisma.applicationForm.count({ where: { guildId: req.guildId! } })) >= 15) throw new HttpError(400, 'Maximal 15 Formulare.', 'LIMIT');
  const f = await prisma.applicationForm.create({ data: { guildId: req.guildId!, ...input, description: input.description || null, questions: input.questions } });
  const published = input.panelChannelId ? await apiBus().call('staff.publishForm', { guildId: req.guildId, id: f.id }, 20_000).catch((err) => ({ ...f, warning: String(err?.message ?? err) })) : f;
  res.status(201).json(published);
});

staffRouter.put('/forms/:id', guildAccess('ADMIN'), async (req, res) => {
  const f = await prisma.applicationForm.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!f) throw new HttpError(404, 'Formular nicht gefunden', 'NOT_FOUND');
  const input = validate(applicationFormSchema, req.body);
  const moved = input.panelChannelId !== f.panelChannelId;
  if (moved) await apiBus().call('staff.unpublishForm', { guildId: req.guildId, id: f.id }).catch(() => undefined);
  const updated = await prisma.applicationForm.update({ where: { id: f.id }, data: { ...input, description: input.description || null, questions: input.questions, messageId: moved ? null : f.messageId } });
  res.json(input.panelChannelId ? await apiBus().call('staff.publishForm', { guildId: req.guildId, id: f.id }, 20_000) : updated);
});

staffRouter.delete('/forms/:id', guildAccess('ADMIN'), async (req, res) => {
  const f = await prisma.applicationForm.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!f) throw new HttpError(404, 'Formular nicht gefunden', 'NOT_FOUND');
  await apiBus().call('staff.unpublishForm', { guildId: req.guildId, id: f.id }).catch(() => undefined);
  await prisma.applicationForm.delete({ where: { id: f.id } });
  res.json({ ok: true });
});

// Bewerbungen
staffRouter.get('/applications', guildAccess('MODERATOR'), async (req, res) => {
  const status = validate(z.enum(['ALL', 'PENDING', 'ACCEPTED', 'DENIED']).default('PENDING'), req.query.status);
  const items = await prisma.application.findMany({ where: { guildId: req.guildId!, ...(status !== 'ALL' ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 100, include: { form: { select: { name: true } } } });
  const who = await people(req.guildId!, items.flatMap((a) => [a.userId, a.reviewerId]));
  res.json(items.map((a) => ({ ...a, user: who(a.userId), reviewer: who(a.reviewerId) })));
});

staffRouter.post('/applications/:id/decide', guildAccess('MODERATOR'), async (req, res) => {
  const body = validate(z.object({ accept: z.boolean(), reason: z.string().max(900).nullable().optional() }), req.body);
  res.json(await apiBus().call('staff.decide', { guildId: req.guildId, id: intParam(req.params.id), actorId: req.session.user!.id, ...body }, 20_000));
});

// Aufgaben
staffRouter.get('/tasks', guildAccess('MODERATOR'), async (req, res) => {
  const tasks = await prisma.staffTask.findMany({ where: { guildId: req.guildId!, OR: [{ status: { not: 'DONE' } }, { doneAt: { gte: new Date(Date.now() - 14 * 86_400_000) } }] }, orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: 300 });
  const who = await people(req.guildId!, tasks.flatMap((t) => [t.assigneeId, t.createdBy]));
  res.json(tasks.map((t) => ({ ...t, assignee: who(t.assigneeId), creator: who(t.createdBy) })));
});

staffRouter.post('/tasks', guildAccess('MODERATOR'), async (req, res) => {
  const input = validate(taskInputSchema, req.body);
  const t = await prisma.staffTask.create({ data: { guildId: req.guildId!, ...input, description: input.description || null, createdBy: req.session.user!.id, doneAt: input.status === 'DONE' ? new Date() : null } });
  if (t.assigneeId) await apiBus().call('staff.notifyTask', { guildId: req.guildId, id: t.id }).catch(() => undefined);
  res.status(201).json(t);
});

staffRouter.patch('/tasks/:id', guildAccess('MODERATOR'), async (req, res) => {
  const t = await prisma.staffTask.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!t) throw new HttpError(404, 'Aufgabe nicht gefunden', 'NOT_FOUND');
  const input = validate(taskInputSchema.partial(), req.body);
  const updated = await prisma.staffTask.update({
    where: { id: t.id },
    data: {
      ...input,
      ...(input.description !== undefined ? { description: input.description || null } : {}),
      ...(input.status ? { doneAt: input.status === 'DONE' ? (t.doneAt ?? new Date()) : null } : {}),
      ...(input.dueAt !== undefined ? { reminded: false } : {}),
    },
  });
  if (input.assigneeId && input.assigneeId !== t.assigneeId) await apiBus().call('staff.notifyTask', { guildId: req.guildId, id: t.id }).catch(() => undefined);
  res.json(updated);
});

staffRouter.delete('/tasks/:id', guildAccess('MODERATOR'), async (req, res) => {
  const t = await prisma.staffTask.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!t) throw new HttpError(404, 'Aufgabe nicht gefunden', 'NOT_FOUND');
  await prisma.staffTask.delete({ where: { id: t.id } });
  res.json({ ok: true });
});

// ─────────────────────────── Backups ───────────────────────────

export const backupsRouter = Router({ mergeParams: true });

backupsRouter.get('/', guildAccess('ADMIN'), async (req, res) => {
  res.json(await prisma.serverBackup.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, auto: true, createdBy: true, stats: true, sizeBytes: true, createdAt: true } }));
});

backupsRouter.post('/', guildAccess('ADMIN'), async (req, res) => {
  const body = validate(z.object({ name: z.string().max(100).optional() }), req.body ?? {});
  res.status(201).json(await apiBus().call('backup.create', { guildId: req.guildId, actorId: req.session.user!.id, ...body }, 60_000));
});

backupsRouter.get('/:id/preview', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('backup.preview', { guildId: req.guildId, id: intParam(req.params.id) }, 30_000));
});

backupsRouter.get('/:id/download', guildAccess('ADMIN'), async (req, res) => {
  const b = await prisma.serverBackup.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!b) throw new HttpError(404, 'Backup nicht gefunden', 'NOT_FOUND');
  res.setHeader('Content-Disposition', `attachment; filename="backup-${b.guildId}-${b.id}.json"`);
  res.json({ name: b.name, createdAt: b.createdAt, ...(b.data as object) });
});

backupsRouter.post('/:id/restore', guildAccess('OWNER'), async (req, res) => {
  const body = validate(z.object({ structure: z.boolean(), modules: z.boolean(), confirm: z.literal('WIEDERHERSTELLEN') }), req.body);
  res.json(await apiBus().call('backup.restore', { guildId: req.guildId, id: intParam(req.params.id), structure: body.structure, modules: body.modules }, 300_000));
});

backupsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  const b = await prisma.serverBackup.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! }, select: { id: true } });
  if (!b) throw new HttpError(404, 'Backup nicht gefunden', 'NOT_FOUND');
  await prisma.serverBackup.delete({ where: { id: b.id } });
  res.json({ ok: true });
});

// ─────────────────────────── Social Feed ───────────────────────────

export const feedsRouter = Router({ mergeParams: true });

feedsRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  const feeds = await prisma.feed.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'asc' } });
  res.json(feeds.map(({ seenIds, ...f }) => ({ ...f, seen: seenIds.length })));
});

feedsRouter.post('/', guildAccess('ADMIN'), async (req, res) => {
  const input = validate(feedInputSchema, req.body);
  if ((await prisma.feed.count({ where: { guildId: req.guildId! } })) >= 25) throw new HttpError(400, 'Maximal 25 Feeds.', 'LIMIT');
  let resolved;
  try {
    resolved = await resolveAndCheckFeed(input.type, input.source);
  } catch (err: any) {
    throw new HttpError(400, String(err?.message ?? 'Feed konnte nicht gelesen werden.'), 'VALIDATION');
  }
  const f = await prisma.feed.create({
    data: {
      guildId: req.guildId!,
      ...input,
      feedUrl: resolved.feedUrl,
      title: resolved.title,
      // Vorhandene Einträge gelten als bekannt – gepostet wird erst, was danach erscheint
      seenIds: resolved.items.map((i) => i.id).slice(0, 150),
      lastCheckedAt: new Date(),
    },
  });
  res.status(201).json({ ...f, seen: f.seenIds.length, latest: resolved.items.slice(0, 3) });
});

feedsRouter.patch('/:id', guildAccess('ADMIN'), async (req, res) => {
  const f = await prisma.feed.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! } });
  if (!f) throw new HttpError(404, 'Feed nicht gefunden', 'NOT_FOUND');
  const input = validate(feedInputSchema.pick({ channelId: true, template: true, pingRoleId: true, ping: true, enabled: true }).partial(), req.body);
  const updated = await prisma.feed.update({ where: { id: f.id }, data: { ...input, ...(input.enabled ? { errorCount: 0 } : {}) } });
  res.json({ ...updated, seen: updated.seenIds.length });
});

feedsRouter.post('/:id/test', guildAccess('ADMIN'), async (req, res) => {
  res.json(await apiBus().call('feeds.test', { guildId: req.guildId, id: intParam(req.params.id) }, 30_000));
});

feedsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  const f = await prisma.feed.findFirst({ where: { id: intParam(req.params.id), guildId: req.guildId! }, select: { id: true } });
  if (!f) throw new HttpError(404, 'Feed nicht gefunden', 'NOT_FOUND');
  await prisma.feed.delete({ where: { id: f.id } });
  res.json({ ok: true });
});
