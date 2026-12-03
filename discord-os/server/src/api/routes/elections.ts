import { Router } from 'express';
import { z } from 'zod';
import type { Election, ElectionCandidate } from '@prisma/client';
import { prisma } from '../../shared/prisma';
import { snowflake } from '../../shared/modules';
import { electionInputSchema, resolutionInputSchema, resolutionOutcome } from '../../shared/community';
import { guildAccess } from '../access';
import { apiBus } from '../bus';
import { HttpError, intParam, validate } from '../http';
import { userAvatarUrl } from '../discord';

/** RAD-Wahlen und Beschlüsse. Einzelne Stimmen sind geheim – die API liefert nur Summen. */
export const electionsRouter = Router({ mergeParams: true });

async function profiles(guildId: string, ids: string[]) {
  const rows = ids.length ? await prisma.memberProfile.findMany({ where: { guildId, userId: { in: ids } }, select: { userId: true, username: true, avatar: true } }) : [];
  const map = new Map(rows.map((r) => [r.userId, r]));
  return (id: string) => ({ userId: id, username: map.get(id)?.username ?? id, avatarUrl: userAvatarUrl(id, map.get(id)?.avatar ?? null) });
}

async function serializeElection(e: Election & { candidates: ElectionCandidate[] }, turnout?: number) {
  const lookup = await profiles(e.guildId, [...e.candidates.map((c) => c.userId), ...e.winners]);
  return {
    ...e,
    turnout: turnout ?? e.turnout,
    candidates: e.candidates.map((c) => ({ ...lookup(c.userId), statement: c.statement, createdAt: c.createdAt })),
    winnerProfiles: e.winners.map(lookup),
  };
}

async function loadElection(guildId: string, id: number) {
  const e = await prisma.election.findFirst({ where: { id, guildId }, include: { candidates: { orderBy: { createdAt: 'asc' } } } });
  if (!e) throw new HttpError(404, 'Wahl nicht gefunden', 'NOT_FOUND');
  return e;
}

electionsRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  const items = await prisma.election.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'desc' }, take: 50, include: { candidates: { orderBy: { createdAt: 'asc' } }, _count: { select: { votes: true } } } });
  res.json(await Promise.all(items.map((e) => serializeElection(e, e.status === 'ENDED' ? e.turnout : e._count.votes))));
});

electionsRouter.get('/:id', guildAccess('MODERATOR'), async (req, res) => {
  const e = await loadElection(req.guildId!, intParam(req.params.id));
  const turnout = e.status === 'ENDED' ? e.turnout : await prisma.electionVote.count({ where: { electionId: e.id } });
  // Stimmabgaben pro Stunde (nur Zeitpunkte, keine Inhalte)
  const timeline = await prisma.$queryRaw<{ t: Date; n: number }[]>`SELECT date_trunc('hour', "createdAt") AS t, COUNT(*)::int AS n FROM "ElectionVote" WHERE "electionId" = ${e.id} GROUP BY 1 ORDER BY 1`;
  res.json({ ...(await serializeElection(e, turnout)), timeline: timeline.map((r) => ({ t: r.t.toISOString(), votes: r.n })) });
});

electionsRouter.post('/', guildAccess('ADMIN'), async (req, res) => {
  const input = validate(electionInputSchema, req.body);
  const now = Date.now();
  const nominationEndsAt = new Date(now + input.nominationHours * 3_600_000);
  const e = await prisma.election.create({
    data: {
      guildId: req.guildId!,
      title: input.title,
      description: input.description || null,
      channelId: input.channelId,
      roleId: input.roleId,
      seats: input.seats,
      votesPerVoter: input.votesPerVoter,
      status: input.nominationHours > 0 ? 'NOMINATION' : 'VOTING',
      nominationEndsAt,
      votingEndsAt: new Date(nominationEndsAt.getTime() + input.votingHours * 3_600_000),
      voterRoleIds: input.voterRoleIds,
      candidateRoleIds: input.candidateRoleIds,
      minMemberDays: input.minMemberDays,
      replaceRole: input.replaceRole,
      termDays: input.termDays,
      repeatDays: input.repeatDays,
      createdBy: req.session.user!.id,
      ...(input.ping ? { ping: input.ping } : {}),
      candidates: input.candidates.length ? { create: input.candidates.map((userId, i) => ({ userId, createdAt: new Date(now + i) })) } : undefined,
    },
  });
  if (e.status === 'VOTING' && input.candidates.length === 0) {
    await prisma.election.delete({ where: { id: e.id } });
    throw new HttpError(400, 'Ohne Kandidaturphase müssen Kandidaten direkt eingetragen werden.', 'VALIDATION');
  }
  try {
    await apiBus().call('election.publish', { guildId: req.guildId, id: e.id }, 20_000);
  } catch (err) {
    await prisma.election.delete({ where: { id: e.id } }).catch(() => undefined);
    throw err;
  }
  res.status(201).json(await serializeElection(await loadElection(req.guildId!, e.id), 0));
});

const editSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  seats: z.number().int().min(1).max(25).optional(),
  votesPerVoter: z.number().int().min(1).max(25).optional(),
  nominationEndsAt: z.coerce.date().optional(),
  votingEndsAt: z.coerce.date().optional(),
  termDays: z.number().int().min(1).max(3650).nullable().optional(),
  repeatDays: z.number().int().min(1).max(3650).nullable().optional(),
});

electionsRouter.patch('/:id', guildAccess('ADMIN'), async (req, res) => {
  const e = await loadElection(req.guildId!, intParam(req.params.id));
  const data = validate(editSchema, req.body);
  if (e.status === 'ENDED' || e.status === 'CANCELLED') {
    // Nach dem Ende ist nur noch die Wiederholung änderbar
    if (Object.keys(data).some((k) => k !== 'repeatDays')) throw new HttpError(400, 'Beendete Wahlen können nicht mehr bearbeitet werden.', 'VALIDATION');
  }
  if (e.status === 'VOTING' && (data.seats !== undefined || data.votesPerVoter !== undefined)) throw new HttpError(400, 'Plätze und Stimmen pro Person sind während der Abstimmung fest.', 'VALIDATION');
  const nom = data.nominationEndsAt ?? e.nominationEndsAt;
  const vote = data.votingEndsAt ?? e.votingEndsAt;
  if (vote <= nom) throw new HttpError(400, 'Die Abstimmung muss nach der Kandidatur enden.', 'VALIDATION');
  await prisma.election.update({ where: { id: e.id }, data });
  await apiBus().call('election.refresh', { guildId: req.guildId, id: e.id }).catch(() => undefined);
  res.json(await serializeElection(await loadElection(req.guildId!, e.id)));
});

electionsRouter.post('/:id/candidates', guildAccess('ADMIN'), async (req, res) => {
  const body = validate(z.object({ userId: snowflake, statement: z.string().max(800).optional() }), req.body);
  const e = await loadElection(req.guildId!, intParam(req.params.id));
  if (e.status !== 'NOMINATION') throw new HttpError(400, 'Kandidaten können nur während der Kandidatur hinzugefügt werden.', 'VALIDATION');
  if (e.candidates.length >= 25) throw new HttpError(400, 'Maximal 25 Kandidaten.', 'LIMIT');
  await prisma.electionCandidate.upsert({ where: { electionId_userId: { electionId: e.id, userId: body.userId } }, create: { electionId: e.id, userId: body.userId, statement: body.statement || null }, update: { statement: body.statement || null } });
  await apiBus().call('election.refresh', { guildId: req.guildId, id: e.id }).catch(() => undefined);
  res.json(await serializeElection(await loadElection(req.guildId!, e.id)));
});

electionsRouter.delete('/:id/candidates/:userId', guildAccess('ADMIN'), async (req, res) => {
  const e = await loadElection(req.guildId!, intParam(req.params.id));
  if (e.status !== 'NOMINATION') throw new HttpError(400, 'Kandidaten können nur während der Kandidatur entfernt werden.', 'VALIDATION');
  await prisma.electionCandidate.deleteMany({ where: { electionId: e.id, userId: String(req.params.userId) } });
  await apiBus().call('election.refresh', { guildId: req.guildId, id: e.id }).catch(() => undefined);
  res.json(await serializeElection(await loadElection(req.guildId!, e.id)));
});

for (const [path, method] of [['start-voting', 'election.startVoting'], ['end', 'election.end'], ['cancel', 'election.cancel']] as const) {
  electionsRouter.post(`/:id/${path}`, guildAccess('ADMIN'), async (req, res) => {
    const e = await loadElection(req.guildId!, intParam(req.params.id));
    await apiBus().call(method, { guildId: req.guildId, id: e.id, actorId: req.session.user!.id }, 60_000);
    res.json(await serializeElection(await loadElection(req.guildId!, e.id)));
  });
}

electionsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  const e = await loadElection(req.guildId!, intParam(req.params.id));
  if (e.status === 'NOMINATION' || e.status === 'VOTING') throw new HttpError(400, 'Laufende Wahlen zuerst beenden oder abbrechen.', 'VALIDATION');
  await prisma.election.delete({ where: { id: e.id } });
  res.json({ ok: true });
});

// ─────────────────────────── Beschlüsse ───────────────────────────

export const resolutionsRouter = Router({ mergeParams: true });

async function loadResolution(guildId: string, id: number) {
  const r = await prisma.resolution.findFirst({ where: { id, guildId } });
  if (!r) throw new HttpError(404, 'Beschluss nicht gefunden', 'NOT_FOUND');
  return r;
}

resolutionsRouter.get('/', guildAccess('MODERATOR'), async (req, res) => {
  const items = await prisma.resolution.findMany({ where: { guildId: req.guildId! }, orderBy: { createdAt: 'desc' }, take: 100, include: { _count: { select: { votes: true } } } });
  res.json(
    items.map(({ _count, ...r }) => ({
      ...r,
      // Während der Abstimmung nur die Beteiligung zeigen, nicht den Zwischenstand
      votesCast: r.status === 'OPEN' ? _count.votes : r.yes + r.no + r.abstain,
      outcome: r.status === 'ENDED' ? resolutionOutcome(r) : null,
    })),
  );
});

resolutionsRouter.post('/', guildAccess('ADMIN'), async (req, res) => {
  const input = validate(resolutionInputSchema, req.body);
  const r = await prisma.resolution.create({
    data: {
      guildId: req.guildId!,
      title: input.title,
      description: input.description || null,
      channelId: input.channelId,
      voterRoleIds: input.voterRoleIds,
      majority: input.majority,
      quorum: input.quorum,
      endsAt: new Date(Date.now() + input.hours * 3_600_000),
      createdBy: req.session.user!.id,
      ...(input.ping ? { ping: input.ping } : {}),
    },
  });
  try {
    res.status(201).json(await apiBus().call('resolution.publish', { guildId: req.guildId, id: r.id }, 20_000));
  } catch (err) {
    await prisma.resolution.delete({ where: { id: r.id } }).catch(() => undefined);
    throw err;
  }
});

for (const action of ['end', 'cancel'] as const) {
  resolutionsRouter.post(`/:id/${action}`, guildAccess('ADMIN'), async (req, res) => {
    const r = await loadResolution(req.guildId!, intParam(req.params.id));
    res.json(await apiBus().call(`resolution.${action}`, { guildId: req.guildId, id: r.id, actorId: req.session.user!.id }, 30_000));
  });
}

resolutionsRouter.delete('/:id', guildAccess('ADMIN'), async (req, res) => {
  const r = await loadResolution(req.guildId!, intParam(req.params.id));
  if (r.status === 'OPEN') throw new HttpError(400, 'Laufende Beschlüsse zuerst beenden oder zurückziehen.', 'VALIDATION');
  await prisma.resolution.delete({ where: { id: r.id } });
  res.json({ ok: true });
});
