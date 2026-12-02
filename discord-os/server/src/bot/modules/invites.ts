import { PermissionFlagsBits, SlashCommandBuilder, type Guild, type Invite } from 'discord.js';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { snowflake } from '../../shared/modules';
import { findUsedInvite, inviteStats, reachedRewards } from '../../shared/engage';
import { renderTemplate } from '../../shared/template';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule } from '../core/types';
import { COLORS, embed } from '../utils/embeds';
import { botCanManageRole, getSendableChannel } from '../utils/discord';
import { parse } from './core';

const log = childLogger('invites');
type Snapshot = Map<string, { uses: number; maxUses: number; inviterId: string | null }>;
const cache = new Map<string, Snapshot>();

function canTrack(guild: Guild) {
  return !!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild);
}

async function snapshot(guild: Guild): Promise<Snapshot | null> {
  if (!canTrack(guild)) return null;
  const invites = await guild.invites.fetch({ cache: false }).catch(() => null);
  if (!invites) return null;
  const snap: Snapshot = new Map();
  for (const inv of invites.values()) snap.set(inv.code, { uses: inv.uses ?? 0, maxUses: inv.maxUses ?? 0, inviterId: inv.inviterId ?? null });
  if (guild.vanityURLCode) {
    const vanity = await guild.fetchVanityData().catch(() => null);
    if (vanity) snap.set(guild.vanityURLCode, { uses: vanity.uses, maxUses: 0, inviterId: null });
  }
  return snap;
}

export async function inviterStats(guildId: string, inviterId: string) {
  const rows = await prisma.inviteJoin.findMany({ where: { guildId, inviterId }, select: { leftAt: true, fake: true } });
  return inviteStats(rows);
}

async function refreshAll(ctx: BotContext) {
  for (const guild of ctx.client.guilds.cache.values()) {
    if (!(await ctx.config.isEnabled(guild.id, 'invites'))) continue;
    const snap = await snapshot(guild);
    if (snap) cache.set(guild.id, snap);
  }
}

export const invitesModule: BotModule = {
  id: 'invites',
  onReady: refreshAll,
  jobs: [{ name: 'invites-refresh', intervalMs: 15 * 60_000, initialDelayMs: 60_000, run: refreshAll }],
  events: {
    inviteCreate(_ctx, inv: Invite) {
      if (!inv.guild) return;
      const snap = cache.get(inv.guild.id) ?? new Map();
      snap.set(inv.code, { uses: inv.uses ?? 0, maxUses: inv.maxUses ?? 0, inviterId: inv.inviterId ?? null });
      cache.set(inv.guild.id, snap);
    },
    inviteDelete(_ctx, inv: Invite) {
      // Nicht sofort löschen: verschwundene Einmal-Einladungen werden beim Beitritt ausgewertet
      void inv;
    },
    async guildMemberAdd(ctx, member) {
      if (member.user.bot) return;
      const cfg = await ctx.config.ifEnabled(member.guild.id, 'invites');
      if (!cfg) return;
      const before = cache.get(member.guild.id) ?? new Map();
      const after = await snapshot(member.guild);
      let used: { code: string; inviterId: string | null } | null = null;
      if (after) {
        used = findUsedInvite(before, after);
        cache.set(member.guild.id, after);
      }
      const fake = cfg.fakeAccountDays > 0 && Date.now() - member.user.createdTimestamp < cfg.fakeAccountDays * 86_400_000;
      const inviterId = used?.inviterId && used.inviterId !== member.id ? used.inviterId : null;
      await prisma.inviteJoin.create({ data: { guildId: member.guild.id, userId: member.id, inviterId, code: used?.code ?? null, fake } });
      const stats = inviterId ? await inviterStats(member.guild.id, inviterId) : null;
      ctx.live(member.guild.id, 'invites.join', { userId: member.id, inviterId, code: used?.code ?? null, fake });

      const ch = await getSendableChannel(member.guild, cfg.logChannelId);
      if (ch) {
        const inviter = inviterId ? await member.guild.members.fetch(inviterId).catch(() => null) : null;
        const isVanity = used?.code && used.code === member.guild.vanityURLCode;
        const text = inviterId
          ? renderTemplate(cfg.joinMessage, { user: `<@${member.id}>`, username: member.user.username, inviter: inviter?.displayName ?? inviterId, inviterMention: `<@${inviterId}>`, invites: stats?.net ?? 0, code: used?.code ?? '' })
          : renderTemplate(cfg.unknownMessage, { user: `<@${member.id}>`, username: member.user.username }) + (isVanity ? ' (Vanity-Link)' : '');
        await ch.send({ content: `${text}${fake ? ' ⚠️ neues Konto' : ''}`, allowedMentions: { parse: [] } }).catch(() => undefined);
      }
      if (inviterId && stats && cfg.rewards.length) {
        const roles = reachedRewards(cfg.rewards, 'invites', stats.net).filter((r) => botCanManageRole(member.guild, r));
        const inviter = await member.guild.members.fetch(inviterId).catch(() => null);
        const missing = roles.filter((r) => inviter && !inviter.roles.cache.has(r));
        if (inviter && missing.length) await inviter.roles.add(missing, 'Einladungs-Belohnung').catch((err) => log.debug({ err: err?.message }, 'Belohnung fehlgeschlagen'));
      }
    },
    async guildMemberRemove(ctx, member) {
      const row = await prisma.inviteJoin.findFirst({ where: { guildId: member.guild.id, userId: member.id, leftAt: null }, orderBy: { joinedAt: 'desc' } });
      if (row) {
        await prisma.inviteJoin.update({ where: { id: row.id }, data: { leftAt: new Date() } });
        ctx.live(member.guild.id, 'invites.leave', { userId: member.id, inviterId: row.inviterId });
      }
    },
  },
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('einladungen')
        .setDescription('Zeigt, wie viele Leute jemand eingeladen hat')
        .addUserOption((o) => o.setName('mitglied').setDescription('Anderes Mitglied anzeigen'))
        .toJSON(),
      async execute(i) {
        const user = i.options.getUser('mitglied') ?? i.user;
        const [stats, top, by] = await Promise.all([
          inviterStats(i.guildId, user.id),
          prisma.inviteJoin.groupBy({ by: ['inviterId'], where: { guildId: i.guildId, inviterId: { not: null }, leftAt: null, fake: false }, _count: true, orderBy: { _count: { inviterId: 'desc' } }, take: 10 }),
          prisma.inviteJoin.findFirst({ where: { guildId: i.guildId, userId: user.id }, orderBy: { joinedAt: 'asc' } }),
        ]);
        const medals = ['🥇', '🥈', '🥉'];
        const e = embed(COLORS.info)
          .setTitle(`📨 Einladungen von ${user.username}`)
          .setDescription(`**${stats.net}** gültige Einladungen\n-# ${stats.total} gesamt · ${stats.left} wieder gegangen · ${stats.fake} neue Konten`)
          .setThumbnail(user.displayAvatarURL({ size: 128 }));
        if (by?.inviterId) e.addFields({ name: 'Selbst eingeladen von', value: `<@${by.inviterId}>` });
        if (top.length) e.addFields({ name: '🏆 Rangliste', value: top.map((t, idx) => `${medals[idx] ?? `**${idx + 1}.**`} <@${t.inviterId}> – ${t._count}`).join('\n') });
        await i.reply({ embeds: [e], allowedMentions: { parse: [] } });
      },
    },
  ],
  rpc: {
    async 'invites.status'(p, ctx) {
      const { guildId } = parse(z.object({ guildId: snowflake }), p);
      const guild = ctx.client.guilds.cache.get(guildId);
      return { canTrack: guild ? canTrack(guild) : false, cached: cache.get(guildId)?.size ?? 0 };
    },
  },
};
