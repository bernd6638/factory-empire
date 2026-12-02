import { MessageFlags, SlashCommandBuilder, type Guild, type Message } from 'discord.js';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { containsThanks, reachedRewards, repCooldownError } from '../../shared/engage';
import type { BotContext, BotModule } from '../core/types';
import { COLORS, embed, truncate } from '../utils/embeds';
import { botCanManageRole } from '../utils/discord';
import { parse } from './core';

type Cfg = ModuleConfig<'reputation'>;

async function ensureProfile(guild: Guild, userId: string) {
  const m = await guild.members.fetch(userId).catch(() => null);
  await prisma.memberProfile.upsert({
    where: { guildId_userId: { guildId: guild.id, userId } },
    create: { guildId: guild.id, userId, username: m?.user.username ?? userId, avatar: m?.user.avatar ?? null, bot: m?.user.bot ?? false },
    update: {},
  });
  return m;
}

async function applyRewards(guild: Guild, userId: string, total: number, cfg: Cfg) {
  if (!cfg.rewards.length) return [];
  const roles = reachedRewards(cfg.rewards, 'rep', total).filter((r) => botCanManageRole(guild, r));
  const m = await guild.members.fetch(userId).catch(() => null);
  const missing = roles.filter((r) => m && !m.roles.cache.has(r));
  if (m && missing.length) await m.roles.add(missing, 'Reputation-Belohnung').catch(() => undefined);
  return missing;
}

/** Vergibt Reputation (mit Wartezeiten). Gibt den neuen Stand zurück oder wirft einen verständlichen Fehler. */
export async function giveRep(ctx: BotContext, guild: Guild, fromId: string, toId: string, opts: { reason?: string | null; source: 'command' | 'thanks' | 'admin'; amount?: number }) {
  const cfg = (await ctx.config.get(guild.id, 'reputation')).config;
  if (opts.source !== 'admin') {
    if (fromId === toId) throw new RpcError('VALIDATION', 'Du kannst dir nicht selbst Reputation geben.');
    const [lastAny, lastSame] = await Promise.all([
      prisma.reputationLog.findFirst({ where: { guildId: guild.id, fromId, source: { not: 'admin' } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      prisma.reputationLog.findFirst({ where: { guildId: guild.id, fromId, toId, source: { not: 'admin' } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    ]);
    const err = repCooldownError(lastAny?.createdAt ?? null, lastSame?.createdAt ?? null, cfg);
    if (err) throw new RpcError('LIMIT', err);
  }
  const target = await ensureProfile(guild, toId);
  if (target?.user.bot) throw new RpcError('VALIDATION', 'Bots können keine Reputation erhalten.');
  const amount = opts.amount ?? 1;
  const [, profile] = await prisma.$transaction([
    prisma.reputationLog.create({ data: { guildId: guild.id, fromId, toId, amount, reason: opts.reason ?? null, source: opts.source } }),
    prisma.memberProfile.update({ where: { guildId_userId: { guildId: guild.id, userId: toId } }, data: { rep: { increment: amount } }, select: { rep: true } }),
  ]);
  const newRoles = await applyRewards(guild, toId, profile.rep, cfg);
  ctx.live(guild.id, 'reputation.given', { fromId, toId, total: profile.rep, source: opts.source });
  return { total: profile.rep, newRoles };
}

async function onMessage(ctx: BotContext, msg: Message) {
  if (!msg.inGuild() || msg.author.bot || !msg.content) return;
  const cfg = await ctx.config.ifEnabled(msg.guildId, 'reputation');
  if (!cfg?.thanksDetection || cfg.ignoredChannelIds.includes(msg.channelId)) return;
  if (!containsThanks(msg.content, cfg.thanksWords)) return;
  // Ziel: erste erwähnte Person, sonst die Person, auf die geantwortet wird
  let targetId = msg.mentions.users.find((u) => !u.bot && u.id !== msg.author.id)?.id ?? null;
  if (!targetId && msg.reference?.messageId) {
    const ref = await msg.fetchReference().catch(() => null);
    if (ref && !ref.author.bot && ref.author.id !== msg.author.id) targetId = ref.author.id;
  }
  if (!targetId) return;
  try {
    const res = await giveRep(ctx, msg.guild, msg.author.id, targetId, { reason: truncate(msg.content, 200), source: 'thanks' });
    await msg.react('💖').catch(() => undefined);
    if (res.newRoles.length && cfg.announce) await msg.channel.send({ content: `🎖️ <@${targetId}> hat **${res.total} Reputation** erreicht und bekommt ${res.newRoles.map((r) => `<@&${r}>`).join(', ')}!`, allowedMentions: { users: [targetId] } }).catch(() => undefined);
  } catch {
    /* Wartezeit oder ungültiges Ziel – bei automatischer Erkennung still ignorieren */
  }
}

export const reputationModule: BotModule = {
  id: 'reputation',
  events: { messageCreate: onMessage },
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('rep')
        .setDescription('Bedanke dich bei jemandem mit +1 Reputation')
        .addUserOption((o) => o.setName('mitglied').setDescription('Wem möchtest du danken?').setRequired(true))
        .addStringOption((o) => o.setName('grund').setDescription('Wofür? (optional)').setMaxLength(200))
        .toJSON(),
      async execute(i, ctx) {
        const user = i.options.getUser('mitglied', true);
        const reason = i.options.getString('grund');
        const res = await giveRep(ctx, i.guild, i.user.id, user.id, { reason, source: 'command' });
        const cfg = (await ctx.config.get(i.guildId, 'reputation')).config;
        await i.reply({
          embeds: [embed(COLORS.success).setDescription(`💖 <@${i.user.id}> gibt <@${user.id}> **+1 Reputation**${reason ? ` – „${reason}“` : ''}\nNeuer Stand: **${res.total}**${res.newRoles.length && cfg.announce ? `\n🎖️ Neue Rolle: ${res.newRoles.map((r) => `<@&${r}>`).join(', ')}` : ''}`)],
          allowedMentions: { users: [user.id] },
        });
      },
    },
    {
      data: new SlashCommandBuilder()
        .setName('reputation')
        .setDescription('Zeigt Reputation und Rangliste')
        .addUserOption((o) => o.setName('mitglied').setDescription('Anderes Mitglied anzeigen'))
        .toJSON(),
      async execute(i) {
        const user = i.options.getUser('mitglied') ?? i.user;
        const [profile, top, recent] = await Promise.all([
          prisma.memberProfile.findUnique({ where: { guildId_userId: { guildId: i.guildId, userId: user.id } }, select: { rep: true } }),
          prisma.memberProfile.findMany({ where: { guildId: i.guildId, rep: { gt: 0 }, inGuild: true }, orderBy: { rep: 'desc' }, take: 10, select: { userId: true, rep: true } }),
          prisma.reputationLog.findMany({ where: { guildId: i.guildId, toId: user.id }, orderBy: { createdAt: 'desc' }, take: 3 }),
        ]);
        const rep = profile?.rep ?? 0;
        const rank = rep > 0 ? (await prisma.memberProfile.count({ where: { guildId: i.guildId, rep: { gt: rep }, inGuild: true } })) + 1 : null;
        const medals = ['🥇', '🥈', '🥉'];
        const e = embed(COLORS.violet)
          .setTitle(`💖 Reputation von ${user.username}`)
          .setThumbnail(user.displayAvatarURL({ size: 128 }))
          .addFields(
            { name: 'Stand', value: `**${rep}**`, inline: true },
            { name: 'Platz', value: rank ? `#${rank}` : '—', inline: true },
          );
        if (recent.length) e.addFields({ name: 'Zuletzt bedankt von', value: recent.map((r) => `<@${r.fromId}>${r.reason ? ` – ${truncate(r.reason, 60)}` : ''}`).join('\n') });
        if (top.length) e.addFields({ name: '🏆 Rangliste', value: top.map((t, idx) => `${medals[idx] ?? `**${idx + 1}.**`} <@${t.userId}> – ${t.rep}`).join('\n') });
        await i.reply({ embeds: [e], allowedMentions: { parse: [] } });
      },
    },
  ],
  rpc: {
    /** Admin-Korrektur aus dem Dashboard (positiv oder negativ). */
    async 'reputation.adjust'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, userId: snowflake, amount: z.number().int().min(-10000).max(10000).refine((v) => v !== 0), actorId: snowflake, reason: z.string().max(200).optional() }), p);
      const guild = ctx.client.guilds.cache.get(input.guildId);
      if (!guild) throw new RpcError('NOT_FOUND', 'Der Bot ist nicht auf diesem Server.');
      return giveRep(ctx, guild, input.actorId, input.userId, { reason: input.reason ?? 'Korrektur durch das Team', source: 'admin', amount: input.amount });
    },
  },
};

