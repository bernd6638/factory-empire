import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Message, type MessageReaction, type PartialMessageReaction, type PartialUser, type User } from 'discord.js';
import { prisma } from '../../shared/prisma';
import { type ModuleConfig } from '../../shared/modules';
import type { BotContext, BotModule } from '../core/types';
import { embed, hexToInt, truncate } from '../utils/embeds';
import { getSendableChannel } from '../utils/discord';

type Cfg = ModuleConfig<'starboard'>;

/** Pro Nachricht nacheinander abarbeiten – verhindert doppelte Starboard-Beiträge bei schnellen Reaktionen. */
const queues = new Map<string, Promise<void>>();

function serial(key: string, fn: () => Promise<void>) {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn).finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
  queues.set(key, next);
  return next;
}

/** Passt die Reaktion zum eingestellten Emoji? (Unicode oder <:name:id>) */
export function emojiMatches(cfgEmoji: string, reaction: { id: string | null; name: string | null }): boolean {
  const custom = /<a?:\w+:(\d+)>/.exec(cfgEmoji);
  if (custom) return reaction.id === custom[1];
  return !reaction.id && reaction.name === cfgEmoji.trim();
}

function header(stars: number, cfg: Cfg, channelId: string) {
  const icon = stars >= cfg.threshold * 4 ? '🌠' : stars >= cfg.threshold * 2 ? '🌟' : cfg.emoji;
  return `${icon} **${stars}** · <#${channelId}>`;
}

function buildPost(msg: Message, stars: number, cfg: Cfg) {
  const e = embed(hexToInt(cfg.color))
    .setAuthor({ name: msg.member?.displayName ?? msg.author.username, iconURL: msg.author.displayAvatarURL({ size: 64 }) })
    .setDescription(truncate(msg.content || (msg.embeds[0]?.description ?? ''), 4000) || null)
    .setTimestamp(msg.createdAt);
  const image = msg.attachments.find((a) => a.contentType?.startsWith('image/'))?.url ?? msg.embeds.find((x) => x.image)?.image?.url;
  if (image) e.setImage(image);
  const others = msg.attachments.filter((a) => !a.contentType?.startsWith('image/'));
  if (others.size) e.addFields({ name: 'Anhänge', value: truncate(others.map((a) => `[${a.name}](${a.url})`).join('\n'), 1000) });
  if (msg.reference?.messageId) e.setFooter({ text: '↩️ Antwort auf eine andere Nachricht' });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Zur Nachricht').setURL(msg.url));
  return { content: header(stars, cfg, msg.channelId), embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

async function countStars(reaction: MessageReaction, msg: Message, cfg: Cfg): Promise<number> {
  let count = reaction.count ?? 0;
  if (!cfg.allowSelfStar && count > 0) {
    const users = await reaction.users.fetch({ limit: 100 }).catch(() => null);
    if (users?.has(msg.author.id)) count -= 1;
  }
  return Math.max(0, count);
}

async function handle(ctx: BotContext, rawReaction: MessageReaction | PartialMessageReaction, user: User | PartialUser) {
  if (user.bot) return;
  const guildId = rawReaction.message.guildId;
  if (!guildId) return;
  const cfg = await ctx.config.ifEnabled(guildId, 'starboard');
  if (!cfg?.channelId || !emojiMatches(cfg.emoji, rawReaction.emoji)) return;
  if (rawReaction.message.channelId === cfg.channelId || cfg.ignoredChannelIds.includes(rawReaction.message.channelId)) return;

  await serial(rawReaction.message.id, async () => {
    const reaction = rawReaction.partial ? await rawReaction.fetch().catch(() => null) : rawReaction;
    if (!reaction) return;
    const msg = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : (reaction.message as Message);
    if (!msg?.guild) return;
    if (cfg.ignoreBots && msg.author.bot) return;
    const stars = await countStars(reaction, msg, cfg);
    const entry = await prisma.starboardEntry.findUnique({ where: { messageId: msg.id } });
    const board = await getSendableChannel(msg.guild, cfg.channelId);
    if (!board) return;

    if (entry?.starboardMessageId) {
      const post = await board.messages.fetch(entry.starboardMessageId).catch(() => null);
      if (stars < cfg.threshold && cfg.removeBelowThreshold) {
        await post?.delete().catch(() => undefined);
        await prisma.starboardEntry.update({ where: { messageId: msg.id }, data: { stars, starboardMessageId: null } });
        return;
      }
      if (post) {
        await post.edit({ content: header(stars, cfg, msg.channelId), allowedMentions: { parse: [] } }).catch(() => undefined);
        await prisma.starboardEntry.update({ where: { messageId: msg.id }, data: { stars } });
        return;
      }
    }
    if (stars < cfg.threshold) {
      if (entry) await prisma.starboardEntry.update({ where: { messageId: msg.id }, data: { stars } });
      return;
    }
    const post = await board.send(buildPost(msg, stars, cfg));
    await prisma.starboardEntry.upsert({
      where: { messageId: msg.id },
      create: { messageId: msg.id, guildId: msg.guild.id, channelId: msg.channelId, authorId: msg.author.id, starboardMessageId: post.id, stars },
      update: { starboardMessageId: post.id, stars },
    });
    ctx.live(msg.guild.id, 'starboard.new', { messageId: msg.id, authorId: msg.author.id, stars });
  });
}

export const starboardModule: BotModule = {
  id: 'starboard',
  events: {
    messageReactionAdd: (ctx, reaction, user) => handle(ctx, reaction, user),
    messageReactionRemove: (ctx, reaction, user) => handle(ctx, reaction, user),
  },
};
