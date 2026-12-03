import type { Feed } from '@prisma/client';
import { z } from 'zod';
import { itemPing, legacyRole, pingAllowed, withPing } from '../../shared/ping';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake } from '../../shared/modules';
import { newFeedItems, renderFeedTemplate, type FeedItem } from '../../shared/engage';
import { fetchFeed } from '../../shared/feedFetch';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule } from '../core/types';
import { getSendableChannel } from '../utils/discord';
import { parse } from './core';

const log = childLogger('feeds');
const SEEN_LIMIT = 150;

async function post(ctx: BotContext, f: Feed, items: FeedItem[]) {
  const guild = ctx.client.guilds.cache.get(f.guildId);
  const ch = guild ? await getSendableChannel(guild, f.channelId) : null;
  if (!ch) throw new Error('Der Bot kann im Ziel-Kanal nicht schreiben.');
  let posted = 0;
  for (const item of items) {
    const ping = itemPing(f.ping, legacyRole(f.pingRoleId));
    await ch.send({ content: withPing(ping, renderFeedTemplate(f.template, item, f.title)), allowedMentions: pingAllowed(ping) });
    posted++;
  }
  return posted;
}

/** Ruft einen Feed ab und postet neue Einträge. Beim ersten Abruf werden nur die vorhandenen Einträge gemerkt. */
export async function checkFeed(ctx: BotContext, f: Feed, maxPerCheck: number, opts: { force?: boolean } = {}) {
  try {
    const feed = await fetchFeed(f.feedUrl);
    const first = !f.lastCheckedAt && f.seenIds.length === 0;
    const fresh = first && !opts.force ? [] : newFeedItems(feed.items, f.seenIds, opts.force ? 1 : maxPerCheck);
    const toPost = opts.force && !fresh.length && feed.items[0] ? [feed.items[0]] : fresh;
    const posted = toPost.length ? await post(ctx, f, toPost) : 0;
    const seen = [...new Set([...feed.items.map((i) => i.id), ...f.seenIds])].slice(0, SEEN_LIMIT);
    await prisma.feed.update({
      where: { id: f.id },
      data: { seenIds: seen, lastCheckedAt: new Date(), errorCount: 0, lastError: null, title: f.title ?? feed.title, ...(posted ? { posts: { increment: posted }, lastPostAt: new Date() } : {}) },
    });
    if (posted) ctx.live(f.guildId, 'feed.posted', { id: f.id, posted });
    return { posted, items: feed.items.length };
  } catch (err: any) {
    const message = String(err?.message ?? err).slice(0, 300);
    const updated = await prisma.feed.update({ where: { id: f.id }, data: { lastCheckedAt: new Date(), errorCount: { increment: 1 }, lastError: message } });
    // Nach vielen Fehlern in Folge pausieren, statt die Quelle dauernd anzufragen
    if (updated.errorCount >= 20) await prisma.feed.update({ where: { id: f.id }, data: { enabled: false } });
    log.debug({ id: f.id, err: message }, 'Feed-Abruf fehlgeschlagen');
    if (opts.force) throw new RpcError('VALIDATION', message);
    return { posted: 0, items: 0, error: message };
  }
}

async function tick(ctx: BotContext) {
  const feeds = await prisma.feed.findMany({ where: { enabled: true }, orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } }, take: 30 });
  for (const f of feeds) {
    if (!ctx.client.guilds.cache.has(f.guildId)) continue;
    const cfg = await ctx.config.ifEnabled(f.guildId, 'feeds');
    if (!cfg) continue;
    if (f.lastCheckedAt && Date.now() - f.lastCheckedAt.getTime() < cfg.intervalMinutes * 60_000) continue;
    await checkFeed(ctx, f, cfg.maxPerCheck);
  }
}

export const feedsModule: BotModule = {
  id: 'feeds',
  jobs: [{ name: 'feeds', intervalMs: 2 * 60_000, initialDelayMs: 45_000, run: tick }],
  rpc: {
    /** Sofort abrufen und den neuesten Eintrag posten (Test). */
    async 'feeds.test'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const f = await prisma.feed.findUnique({ where: { id: input.id } });
      if (!f || f.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Feed nicht gefunden.');
      return checkFeed(ctx, f, 1, { force: true });
    },
  },
};
