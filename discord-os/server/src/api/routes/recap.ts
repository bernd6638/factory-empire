import { Router } from 'express';
import { z } from 'zod';
import { snowflake } from '../../shared/modules';
import { pingSchema } from '../../shared/ping';
import { computeRecap, previousPeriod, type RecapPeriod } from '../../shared/recap';
import { guildAccess } from '../access';
import { apiBus } from '../bus';
import { validate } from '../http';
import { userAvatarUrl } from '../discord';

export const recapRouter = Router({ mergeParams: true });

const query = z.object({
  kind: z.enum(['month', 'year']).default('month'),
  year: z.coerce.number().int().min(2015).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

function toPeriod(q: z.infer<typeof query>): RecapPeriod {
  const def = previousPeriod(q.kind);
  if (q.kind === 'year') return { kind: 'year', year: q.year ?? def.year };
  return { kind: 'month', year: q.year ?? def.year, month: q.month ?? (def.kind === 'month' ? def.month : 1) };
}

recapRouter.get('/', guildAccess('VIEWER'), async (req, res) => {
  const r = await computeRecap(req.guildId!, toPeriod(validate(query, req.query)));
  const withAvatar = <T extends { userId: string; avatar: string | null }>(p: T) => ({ ...p, avatarUrl: userAvatarUrl(p.userId, p.avatar) });
  res.json({
    ...r,
    topChatters: r.topChatters.map(withAvatar),
    topVoice: r.topVoice.map(withAvatar),
    mostHelpful: r.mostHelpful.map(withAvatar),
    topInviters: r.topInviters.map(withAvatar),
    starAuthor: r.starAuthor ? withAvatar(r.starAuthor) : null,
  });
});

recapRouter.post('/post', guildAccess('ADMIN'), async (req, res) => {
  const body = validate(query.extend({ channelId: snowflake.nullable().optional(), ping: pingSchema.nullable().optional() }), req.body ?? {});
  res.json(await apiBus().call('recap.post', { guildId: req.guildId, period: toPeriod(body), channelId: body.channelId ?? null, ping: body.ping ?? null }, 30_000));
});
