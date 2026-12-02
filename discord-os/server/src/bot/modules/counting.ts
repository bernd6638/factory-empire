import { type Message } from 'discord.js';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake } from '../../shared/modules';
import { EMPTY_COUNTING, applyCount, parseCount, type CountingState } from '../../shared/community';
import type { BotContext, BotModule } from '../core/types';
import { getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

const KEY = 'counting';
type State = CountingState & { lastMessageId?: string | null };

const cache = new Map<string, State>();
const queues = new Map<string, Promise<unknown>>();

function serial<T>(guildId: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(guildId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(guildId, next.catch(() => undefined));
  return next;
}

export async function loadState(guildId: string): Promise<State> {
  const hit = cache.get(guildId);
  if (hit) return hit;
  const row = await prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId, moduleKey: KEY, key: 'state' } } });
  const state: State = { ...EMPTY_COUNTING, ...((row?.value as Partial<State>) ?? {}) };
  cache.set(guildId, state);
  return state;
}

async function saveState(guildId: string, state: State) {
  cache.set(guildId, state);
  const value = state as unknown as Prisma.InputJsonValue;
  await prisma.moduleData.upsert({ where: { guildId_moduleKey_key: { guildId, moduleKey: KEY, key: 'state' } }, create: { guildId, moduleKey: KEY, key: 'state', value }, update: { value } });
}

async function onMessage(ctx: BotContext, msg: Message) {
  if (!msg.inGuild() || msg.author.bot || msg.system) return;
  const cfg = await ctx.config.ifEnabled(msg.guildId, 'counting');
  if (!cfg?.channelId || msg.channelId !== cfg.channelId) return;
  const value = parseCount(msg.content, cfg.allowMath);
  if (value === null) return; // normale Unterhaltung stört das Zählen nicht

  await serial(msg.guildId, async () => {
    const state = await loadState(msg.guildId);
    const prevHigh = state.highscore;
    const res = applyCount(state, msg.author.id, value, cfg);
    if (res.ok) {
      await saveState(msg.guildId, { ...res.state, lastMessageId: msg.id });
      await msg.react(value % 100 === 0 && cfg.celebrate ? '💯' : '✅').catch(() => undefined);
      if (cfg.celebrate && res.record && prevHigh > 0 && value === prevHigh + 1) {
        await msg.channel.send({ content: `🏆 Neuer Rekord! Ihr habt den alten Höchststand von **${prevHigh}** geknackt – weiter so!`, allowedMentions: { parse: [] } }).catch(() => undefined);
      }
      ctx.live(msg.guildId, 'counting.update', { current: value, userId: msg.author.id, record: res.record });
      return;
    }
    await saveState(msg.guildId, { ...res.state, lastMessageId: cfg.resetOnFail ? null : state.lastMessageId });
    const why = res.reason === 'twice' ? 'du darfst nicht zweimal hintereinander zählen' : `die richtige Zahl war **${res.expected}**`;
    if (cfg.deleteWrong && !cfg.resetOnFail) {
      await msg.delete().catch(() => undefined);
      const warn = await msg.channel.send({ content: `<@${msg.author.id}> ✋ Falsch – ${why}.`, allowedMentions: { users: [msg.author.id] } }).catch(() => null);
      if (warn) setTimeout(() => void warn.delete().catch(() => undefined), 6_000);
    } else {
      await msg.react('❌').catch(() => undefined);
      await msg.channel
        .send({
          content: cfg.resetOnFail
            ? `💥 <@${msg.author.id}> hat die Kette bei **${state.current}** unterbrochen – ${why}. Es geht wieder bei **1** los!${state.current >= prevHigh && state.current > 0 ? ' (Das war trotzdem ein Rekord 🏆)' : ''}`
            : `<@${msg.author.id}> ✋ Falsch – ${why}. Weiter geht's mit **${res.expected}**.`,
          allowedMentions: { users: [msg.author.id] },
        })
        .catch(() => undefined);
    }
    ctx.live(msg.guildId, 'counting.update', { current: res.state.current, fail: true, userId: msg.author.id });
  });
}

const input = z.object({ guildId: snowflake });

export const countingModule: BotModule = {
  id: 'counting',
  events: {
    messageCreate: onMessage,
    async messageDelete(ctx, msg) {
      if (!msg.guildId) return;
      const cfg = await ctx.config.ifEnabled(msg.guildId, 'counting');
      if (!cfg?.channelId || msg.channelId !== cfg.channelId) return;
      const state = await loadState(msg.guildId);
      if (state.lastMessageId !== msg.id) return;
      // Die zuletzt gezählte Zahl wurde gelöscht → für alle sichtbar machen, damit niemand durcheinanderkommt
      const ch = await getSendableChannel(getGuild(ctx, msg.guildId), cfg.channelId);
      await ch?.send({ content: `👀 ${state.lastUserId ? `<@${state.lastUserId}>` : 'Jemand'} hat die Zahl **${state.current}** gelöscht. Die nächste Zahl ist **${state.current + 1}**.`, allowedMentions: { parse: [] } }).catch(() => undefined);
    },
  },
  rpc: {
    async 'counting.state'(p) {
      const { guildId } = parse(input, p);
      return loadState(guildId);
    },
    async 'counting.set'(p, ctx) {
      const { guildId, current } = parse(input.extend({ current: z.number().int().min(0).max(1_000_000_000) }), p);
      return serial(guildId, async () => {
        const state = await loadState(guildId);
        const next: State = { ...state, current, lastUserId: null, lastMessageId: null, highscore: Math.max(state.highscore, current) };
        await saveState(guildId, next);
        const cfg = await ctx.config.ifEnabled(guildId, 'counting');
        if (cfg?.channelId) {
          const ch = await getSendableChannel(getGuild(ctx, guildId), cfg.channelId);
          await ch?.send({ content: current === 0 ? '🔄 Der Zähler wurde vom Team zurückgesetzt. Los geht\'s bei **1**!' : `🔧 Der Zähler wurde vom Team auf **${current}** gesetzt. Weiter mit **${current + 1}**.`, allowedMentions: { parse: [] } }).catch(() => undefined);
        }
        return next;
      });
    },
    async 'counting.resetStats'(p) {
      const { guildId } = parse(input, p);
      return serial(guildId, async () => {
        const state = await loadState(guildId);
        if (!state) throw new RpcError('NOT_FOUND', 'Kein Zählstand.');
        const next: State = { ...EMPTY_COUNTING, current: state.current, lastUserId: state.lastUserId, lastMessageId: state.lastMessageId ?? null, highscore: state.current };
        await saveState(guildId, next);
        return next;
      });
    },
  },
};

/** Für Tests und das Zurücksetzen der Moduldaten. */
export function clearCountingCache(guildId?: string) {
  if (guildId) cache.delete(guildId);
  else cache.clear();
}
