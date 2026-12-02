import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type GuildMember,
} from 'discord.js';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake, type ModuleConfig } from '../../shared/modules';
import { captchaCode } from '../../shared/community';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule, ComponentInteraction } from '../core/types';
import { COLORS, embed, failure, hexToInt, success } from '../utils/embeds';
import { botCanManageRole, botCanModerate, getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

const log = childLogger('verification');
type Cfg = ModuleConfig<'verification'>;

/** Offene Captcha-Codes pro guild:user (5 Minuten gültig). */
const pending = new Map<string, { code: string; expires: number; attempts: number }>();
const KEY = 'verification';

function buildPanel(cfg: Cfg) {
  const e = embed(hexToInt(cfg.panel.color)).setTitle(cfg.panel.title).setDescription(cfg.panel.description).setTimestamp(null);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('verify:start').setLabel(cfg.panel.buttonLabel || 'Verifizieren').setEmoji('✅').setStyle(ButtonStyle.Success),
  );
  return { embeds: [e], components: [row] };
}

function isVerified(m: GuildMember, cfg: Cfg) {
  return !!cfg.verifiedRoleId && m.roles.cache.has(cfg.verifiedRoleId) && !(cfg.unverifiedRoleId && m.roles.cache.has(cfg.unverifiedRoleId));
}

async function complete(m: GuildMember, cfg: Cfg, ctx: BotContext) {
  if (cfg.verifiedRoleId) await m.roles.add(cfg.verifiedRoleId, 'Verifizierung abgeschlossen');
  if (cfg.unverifiedRoleId && m.roles.cache.has(cfg.unverifiedRoleId)) await m.roles.remove(cfg.unverifiedRoleId, 'Verifizierung abgeschlossen').catch(() => undefined);
  await prisma.moduleData.deleteMany({ where: { guildId: m.guild.id, moduleKey: KEY, key: `pending:${m.id}` } });
  await bumpCounter(m.guild.id, 'verified');
  ctx.live(m.guild.id, 'verification.done', { userId: m.id, username: m.user.username });
  const logCh = await getSendableChannel(m.guild, cfg.logChannelId);
  await logCh?.send({ embeds: [embed(COLORS.success).setDescription(`✅ <@${m.id}> (**${m.user.username}**) hat sich verifiziert.`)], allowedMentions: { parse: [] } }).catch(() => undefined);
}

async function bumpCounter(guildId: string, field: 'verified' | 'failed' | 'kicked') {
  const row = await prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId, moduleKey: KEY, key: 'stats' } } });
  const v = { verified: 0, failed: 0, kicked: 0, ...((row?.value as Record<string, number>) ?? {}) };
  v[field] += 1;
  await prisma.moduleData.upsert({ where: { guildId_moduleKey_key: { guildId, moduleKey: KEY, key: 'stats' } }, create: { guildId, moduleKey: KEY, key: 'stats', value: v }, update: { value: v } });
}

function precheck(m: GuildMember, cfg: Cfg): string | null {
  if (!cfg.verifiedRoleId) return 'Die Verifizierung ist noch nicht eingerichtet (keine Rolle festgelegt). Bitte melde dich beim Team.';
  if (!botCanManageRole(m.guild, cfg.verifiedRoleId)) return 'Der Bot kann die Verifizierungsrolle nicht vergeben. Bitte melde dich beim Team.';
  if (cfg.minAccountAgeDays && Date.now() - m.user.createdTimestamp < cfg.minAccountAgeDays * 86_400_000) return `Dein Discord-Konto muss mindestens ${cfg.minAccountAgeDays} Tage alt sein. Versuche es später erneut.`;
  return null;
}

async function handleComponent(i: ComponentInteraction, args: string[], ctx: BotContext) {
  const cfg = (await ctx.config.get(i.guildId, 'verification')).config;
  const key = `${i.guildId}:${i.user.id}`;

  if (args[0] === 'start' && i.isButton()) {
    if (isVerified(i.member, cfg)) {
      await i.reply({ embeds: [success('Du bist bereits verifiziert.')], flags: MessageFlags.Ephemeral });
      return;
    }
    const problem = precheck(i.member, cfg);
    if (problem) {
      await bumpCounter(i.guildId, 'failed');
      throw new RpcError('FORBIDDEN', problem);
    }
    if (cfg.mode === 'button') {
      await complete(i.member, cfg, ctx);
      await i.reply({ embeds: [success('Du bist jetzt verifiziert – willkommen! 🎉')], flags: MessageFlags.Ephemeral });
      return;
    }
    const code = captchaCode();
    pending.set(key, { code, expires: Date.now() + 5 * 60_000, attempts: 0 });
    // Zeichen mit Leerzeichen getrennt, damit einfache Bots den Code nicht direkt kopieren
    await i.reply({
      embeds: [embed(COLORS.info).setTitle('🔐 Sicherheitscode').setDescription(`Gib diesen Code ein (ohne Leerzeichen):\n\n# ${code.split('').join(' ')}\n\n-# Gültig für 5 Minuten.`)],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('verify:enter').setLabel('Code eingeben').setEmoji('⌨️').setStyle(ButtonStyle.Primary))],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (args[0] === 'enter' && i.isButton()) {
    const p = pending.get(key);
    if (!p || p.expires < Date.now()) throw new RpcError('VALIDATION', 'Der Code ist abgelaufen. Klicke erneut auf „Verifizieren“.');
    const modal = new ModalBuilder()
      .setCustomId('verify:submit')
      .setTitle('Verifizierung')
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('code').setLabel('Sicherheitscode').setStyle(TextInputStyle.Short).setMinLength(4).setMaxLength(12).setRequired(true)));
    await i.showModal(modal);
    return;
  }

  if (args[0] === 'submit' && i.isModalSubmit()) {
    const p = pending.get(key);
    if (!p || p.expires < Date.now()) throw new RpcError('VALIDATION', 'Der Code ist abgelaufen. Klicke erneut auf „Verifizieren“.');
    const input = i.fields.getTextInputValue('code').replace(/\s+/g, '').toUpperCase();
    if (input !== p.code) {
      p.attempts += 1;
      await bumpCounter(i.guildId, 'failed');
      if (p.attempts >= 3) pending.delete(key);
      await i.reply({ embeds: [failure(p.attempts >= 3 ? 'Zu viele falsche Versuche. Fordere einen neuen Code an.' : `Falscher Code. Noch ${3 - p.attempts} Versuch(e).`)], flags: MessageFlags.Ephemeral });
      return;
    }
    pending.delete(key);
    const problem = precheck(i.member, cfg);
    if (problem) throw new RpcError('FORBIDDEN', problem);
    await complete(i.member, cfg, ctx);
    await i.reply({ embeds: [success('Code korrekt – du bist jetzt verifiziert! 🎉')], flags: MessageFlags.Ephemeral });
  }
}

/** Nicht verifizierte Mitglieder nach Ablauf der Frist entfernen. */
async function kickTick(ctx: BotContext) {
  const now = Date.now();
  for (const [k, p] of pending) if (p.expires < now) pending.delete(k);
  const rows = await prisma.moduleData.findMany({ where: { moduleKey: KEY, key: { startsWith: 'pending:' } }, take: 200 });
  for (const row of rows) {
    const deadline = Number((row.value as { kickAt?: number })?.kickAt ?? 0);
    if (!deadline || deadline > now) continue;
    await prisma.moduleData.delete({ where: { guildId_moduleKey_key: { guildId: row.guildId, moduleKey: KEY, key: row.key } } }).catch(() => undefined);
    const guild = ctx.client.guilds.cache.get(row.guildId);
    const cfg = guild ? await ctx.config.ifEnabled(row.guildId, 'verification') : null;
    if (!guild || !cfg || !cfg.kickAfterMinutes) continue;
    const m = await guild.members.fetch(row.key.slice('pending:'.length)).catch(() => null);
    if (!m || isVerified(m, cfg) || !botCanModerate(m) || !guild.members.me?.permissions.has(PermissionFlagsBits.KickMembers)) continue;
    await m.send(`Du wurdest von **${guild.name}** entfernt, weil du dich nicht innerhalb von ${cfg.kickAfterMinutes} Minuten verifiziert hast. Du kannst jederzeit erneut beitreten.`).catch(() => undefined);
    await m.kick('Nicht rechtzeitig verifiziert').catch((err) => log.debug({ err: err?.message }, 'Kick fehlgeschlagen'));
    await bumpCounter(guild.id, 'kicked');
    ctx.live(guild.id, 'verification.kicked', { userId: m.id });
  }
}

export const verificationModule: BotModule = {
  id: 'verification',
  components: [{ prefix: 'verify', handle: handleComponent }],
  jobs: [{ name: 'verification-kick', intervalMs: 60_000, initialDelayMs: 20_000, run: kickTick }],
  events: {
    async guildMemberAdd(ctx, member) {
      if (member.user.bot) return;
      const cfg = await ctx.config.ifEnabled(member.guild.id, 'verification');
      if (!cfg) return;
      if (cfg.unverifiedRoleId && botCanManageRole(member.guild, cfg.unverifiedRoleId)) await member.roles.add(cfg.unverifiedRoleId, 'Noch nicht verifiziert').catch(() => undefined);
      if (cfg.kickAfterMinutes) {
        await prisma.moduleData.upsert({
          where: { guildId_moduleKey_key: { guildId: member.guild.id, moduleKey: KEY, key: `pending:${member.id}` } },
          create: { guildId: member.guild.id, moduleKey: KEY, key: `pending:${member.id}`, value: { kickAt: Date.now() + cfg.kickAfterMinutes * 60_000 } },
          update: { value: { kickAt: Date.now() + cfg.kickAfterMinutes * 60_000 } },
        });
      }
    },
    async guildMemberRemove(_ctx, member) {
      await prisma.moduleData.deleteMany({ where: { guildId: member.guild.id, moduleKey: KEY, key: `pending:${member.id}` } });
    },
  },
  rpc: {
    async 'verification.publish'(p, ctx) {
      const { guildId } = parse(z.object({ guildId: snowflake }), p);
      const guild = getGuild(ctx, guildId);
      const { config } = await ctx.config.get(guildId, 'verification');
      if (!config.panel.channelId) throw new RpcError('VALIDATION', 'Bitte zuerst einen Kanal für das Panel wählen und speichern.');
      if (!config.verifiedRoleId) throw new RpcError('VALIDATION', 'Bitte zuerst die Rolle „Verifiziert“ festlegen und speichern.');
      const ch = await getSendableChannel(guild, config.panel.channelId);
      if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann in diesem Kanal nicht schreiben.');
      const payload = buildPanel(config);
      if (config.panel.messageId) {
        const msg = await ch.messages.fetch(config.panel.messageId).catch(() => null);
        if (msg) {
          await msg.edit(payload);
          return { messageId: msg.id, updated: true };
        }
      }
      const msg = await ch.send(payload);
      await ctx.config.patch(guildId, 'verification', (c) => {
        c.panel.messageId = msg.id;
      });
      return { messageId: msg.id, updated: false };
    },
    async 'verification.status'(p, ctx) {
      const { guildId } = parse(z.object({ guildId: snowflake }), p);
      const guild = getGuild(ctx, guildId);
      const { config } = await ctx.config.get(guildId, 'verification');
      const role = (id: string | null) => (id ? { id, exists: guild.roles.cache.has(id), manageable: botCanManageRole(guild, id) } : null);
      const [stats, waiting] = await Promise.all([
        prisma.moduleData.findUnique({ where: { guildId_moduleKey_key: { guildId, moduleKey: KEY, key: 'stats' } } }),
        prisma.moduleData.count({ where: { guildId, moduleKey: KEY, key: { startsWith: 'pending:' } } }),
      ]);
      return {
        verifiedRole: role(config.verifiedRoleId),
        unverifiedRole: role(config.unverifiedRoleId),
        canKick: !!guild.members.me?.permissions.has(PermissionFlagsBits.KickMembers),
        stats: { verified: 0, failed: 0, kicked: 0, ...((stats?.value as Record<string, number>) ?? {}) },
        waiting,
      };
    },
  },
};
