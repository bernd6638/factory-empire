import { ChannelType, OverwriteType, PermissionFlagsBits, PermissionsBitField, type Guild, type GuildChannelCreateOptions, type OverwriteResolvable } from 'discord.js';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake } from '../../shared/modules';
import { planRestore, type BackupChannel, type BackupData } from '../../shared/engage';
import { childLogger } from '../../shared/logger';
import type { BotContext, BotModule } from '../core/types';
import { getGuild, parse } from './core';

const log = childLogger('backup');
const running = new Set<string>();

/** Momentaufnahme von Rollen, Kanälen, Berechtigungen, Server- und Moduleinstellungen. */
export async function snapshotGuild(guild: Guild): Promise<BackupData> {
  await guild.channels.fetch().catch(() => undefined);
  await guild.roles.fetch().catch(() => undefined);
  const roleName = (id: string) => (id === guild.id ? '@everyone' : (guild.roles.cache.get(id)?.name ?? null));
  const roles = guild.roles.cache
    .filter((r) => !r.managed)
    .sort((a, b) => a.position - b.position)
    .map((r) => ({ id: r.id, name: r.id === guild.id ? '@everyone' : r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.bitfield.toString(), position: r.position }));
  const channels: BackupChannel[] = guild.channels.cache
    .filter((c) => !c.isThread())
    .map((c) => {
      const ch = c as unknown as {
        id: string;
        name: string;
        type: number;
        parent: { name: string } | null;
        rawPosition?: number;
        position?: number;
        topic?: string | null;
        nsfw?: boolean;
        rateLimitPerUser?: number;
        bitrate?: number;
        userLimit?: number;
        permissionOverwrites?: { cache: Map<string, { id: string; type: OverwriteType; allow: PermissionsBitField; deny: PermissionsBitField }> };
      };
      const overwrites = [...(ch.permissionOverwrites?.cache.values() ?? [])]
        .map((o) => ({ target: o.type === OverwriteType.Role ? (roleName(o.id) ?? '') : o.id, type: o.type === OverwriteType.Role ? ('role' as const) : ('member' as const), allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() }))
        .filter((o) => o.target);
      return {
        id: ch.id,
        name: ch.name,
        type: ch.type,
        parent: ch.parent?.name ?? null,
        position: ch.rawPosition ?? ch.position ?? 0,
        topic: ch.topic ?? null,
        nsfw: !!ch.nsfw,
        rateLimit: ch.rateLimitPerUser ?? 0,
        bitrate: ch.bitrate ?? null,
        userLimit: ch.userLimit ?? null,
        overwrites,
      };
    });
  const modules = await prisma.guildModule.findMany({ where: { guildId: guild.id }, select: { moduleKey: true, enabled: true, config: true } });
  return {
    version: 1,
    guild: {
      name: guild.name,
      verificationLevel: guild.verificationLevel,
      explicitContentFilter: guild.explicitContentFilter,
      defaultMessageNotifications: guild.defaultMessageNotifications,
      afkTimeout: guild.afkTimeout,
      afkChannel: guild.afkChannel?.name ?? null,
      systemChannel: guild.systemChannel?.name ?? null,
    },
    roles,
    channels,
    modules,
  };
}

export async function createBackup(ctx: BotContext, guildId: string, opts: { name?: string; auto?: boolean; createdBy?: string | null }) {
  const guild = getGuild(ctx, guildId);
  const data = await snapshotGuild(guild);
  const json = JSON.stringify(data);
  const b = await prisma.serverBackup.create({
    data: {
      guildId,
      name: opts.name || `${opts.auto ? 'Automatisch' : 'Backup'} ${new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })}`,
      auto: !!opts.auto,
      createdBy: opts.createdBy ?? null,
      stats: { roles: data.roles.length, channels: data.channels.length, modules: data.modules.length },
      data: data as unknown as Prisma.InputJsonValue,
      sizeBytes: Buffer.byteLength(json),
    },
    select: { id: true, name: true, auto: true, stats: true, sizeBytes: true, createdAt: true },
  });
  ctx.live(guildId, 'backup.created', { id: b.id });
  return b;
}

const CREATABLE = new Set<number>([ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildCategory, ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice, ChannelType.GuildForum]);

/**
 * Sichere Wiederherstellung: legt nur fehlende Rollen/Kanäle an und/oder setzt Moduleinstellungen zurück.
 * Es wird nie etwas gelöscht.
 */
export async function restoreBackup(ctx: BotContext, guildId: string, id: number, parts: { structure: boolean; modules: boolean }) {
  const b = await prisma.serverBackup.findUnique({ where: { id } });
  if (!b || b.guildId !== guildId) throw new RpcError('NOT_FOUND', 'Backup nicht gefunden.');
  if (running.has(guildId)) throw new RpcError('LIMIT', 'Es läuft bereits eine Wiederherstellung.');
  const data = b.data as unknown as BackupData;
  const guild = getGuild(ctx, guildId);
  const result = { rolesCreated: 0, channelsCreated: 0, modulesRestored: 0, errors: [] as string[] };
  running.add(guildId);
  try {
    if (parts.structure) {
      const me = guild.members.me!;
      if (!me.permissions.has([PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels])) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot braucht „Rollen verwalten“ und „Kanäle verwalten“.');
      const plan = planRestore(data, {
        roles: guild.roles.cache.map((r) => ({ name: r.id === guild.id ? '@everyone' : r.name })),
        channels: guild.channels.cache.filter((c) => !c.isThread()).map((c) => ({ name: c.name, type: c.type, parentName: (c as { parent?: { name: string } | null }).parent?.name ?? null })),
      });
      const allowed = me.permissions.bitfield;
      for (const r of plan.createRoles) {
        await guild.roles
          .create({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions) & allowed, reason: `Backup #${b.id} wiederhergestellt` })
          .then(() => result.rolesCreated++)
          .catch((err) => result.errors.push(`Rolle „${r.name}“: ${err?.message ?? err}`));
      }
      const roleId = (name: string) => (name === '@everyone' ? guild.id : guild.roles.cache.find((r) => r.name === name)?.id);
      const overwrites = (c: BackupChannel): OverwriteResolvable[] => {
        const out: OverwriteResolvable[] = [];
        for (const o of c.overwrites) {
          const id = o.type === 'role' ? roleId(o.target) : guild.members.cache.has(o.target) ? o.target : undefined;
          if (id) out.push({ id, allow: BigInt(o.allow) & allowed, deny: BigInt(o.deny), type: o.type === 'role' ? OverwriteType.Role : OverwriteType.Member });
        }
        return out;
      };
      const create = async (c: BackupChannel, parentId?: string) => {
        if (!CREATABLE.has(c.type)) return;
        const opts = {
          name: c.name,
          type: c.type,
          parent: parentId,
          topic: c.topic ?? undefined,
          nsfw: c.nsfw,
          rateLimitPerUser: c.rateLimit || undefined,
          userLimit: c.userLimit || undefined,
          permissionOverwrites: overwrites(c),
          reason: `Backup #${b.id} wiederhergestellt`,
        } as GuildChannelCreateOptions;
        await guild.channels
          .create(opts)
          .then(() => result.channelsCreated++)
          .catch((err) => result.errors.push(`Kanal „${c.name}“: ${err?.message ?? err}`));
      };
      for (const c of plan.createCategories) await create(c);
      for (const c of plan.createChannels) {
        const parent = c.parent ? guild.channels.cache.find((x) => x.type === ChannelType.GuildCategory && x.name === c.parent) : undefined;
        await create(c, parent?.id);
      }
    }
    if (parts.modules) {
      for (const m of data.modules) {
        await prisma.guildModule.upsert({
          where: { guildId_moduleKey: { guildId, moduleKey: m.moduleKey } },
          create: { guildId, moduleKey: m.moduleKey, enabled: m.enabled, config: (m.config ?? {}) as Prisma.InputJsonValue },
          update: { enabled: m.enabled, config: (m.config ?? {}) as Prisma.InputJsonValue },
        });
        result.modulesRestored++;
      }
      ctx.config.invalidate(guildId, '*');
      await ctx.bus.publishConfigChange(guildId, '*').catch(() => undefined);
    }
  } finally {
    running.delete(guildId);
  }
  await ctx.logs.write({ guildId, category: 'server', type: 'backupRestore', summary: `Backup „${b.name}“ wiederhergestellt: ${result.rolesCreated} Rollen, ${result.channelsCreated} Kanäle, ${result.modulesRestored} Module`, data: result });
  ctx.live(guildId, 'backup.restored', { id, ...result });
  return { ...result, errors: result.errors.slice(0, 20) };
}

async function autoBackups(ctx: BotContext) {
  for (const guild of ctx.client.guilds.cache.values()) {
    if (!(await ctx.config.isEnabled(guild.id, 'backup'))) continue;
    const { config } = await ctx.config.get(guild.id, 'backup');
    if (!config.autoDays) continue;
    const last = await prisma.serverBackup.findFirst({ where: { guildId: guild.id, auto: true }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (last && Date.now() - last.createdAt.getTime() < config.autoDays * 86_400_000) continue;
    try {
      await createBackup(ctx, guild.id, { auto: true });
      const old = await prisma.serverBackup.findMany({ where: { guildId: guild.id, auto: true }, orderBy: { createdAt: 'desc' }, skip: config.keep, select: { id: true } });
      if (old.length) await prisma.serverBackup.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    } catch (err: any) {
      log.warn({ err: err?.message, guildId: guild.id }, 'Automatisches Backup fehlgeschlagen');
    }
  }
}

export const backupModule: BotModule = {
  id: 'backup',
  jobs: [{ name: 'backup-auto', intervalMs: 60 * 60_000, initialDelayMs: 5 * 60_000, run: autoBackups }],
  rpc: {
    async 'backup.create'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, name: z.string().max(100).optional(), actorId: snowflake.optional() }), p);
      const count = await prisma.serverBackup.count({ where: { guildId: input.guildId, auto: false } });
      if (count >= 25) throw new RpcError('LIMIT', 'Maximal 25 manuelle Backups – bitte alte löschen.');
      return createBackup(ctx, input.guildId, { name: input.name, createdBy: input.actorId });
    },
    async 'backup.preview'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int() }), p);
      const b = await prisma.serverBackup.findUnique({ where: { id: input.id } });
      if (!b || b.guildId !== input.guildId) throw new RpcError('NOT_FOUND', 'Backup nicht gefunden.');
      const guild = getGuild(ctx, input.guildId);
      const plan = planRestore(b.data as unknown as BackupData, {
        roles: guild.roles.cache.map((r) => ({ name: r.id === guild.id ? '@everyone' : r.name })),
        channels: guild.channels.cache.filter((c) => !c.isThread()).map((c) => ({ name: c.name, type: c.type, parentName: (c as { parent?: { name: string } | null }).parent?.name ?? null })),
      });
      return {
        createRoles: plan.createRoles.map((r) => r.name),
        createChannels: [...plan.createCategories, ...plan.createChannels].map((c) => ({ name: c.name, type: c.type, parent: c.parent })),
        existingRoles: plan.existingRoles,
        existingChannels: plan.existingChannels,
      };
    },
    async 'backup.restore'(p, ctx) {
      const input = parse(z.object({ guildId: snowflake, id: z.number().int(), structure: z.boolean(), modules: z.boolean() }), p);
      if (!input.structure && !input.modules) throw new RpcError('VALIDATION', 'Bitte mindestens einen Teil auswählen.');
      return restoreBackup(ctx, input.guildId, input.id, input);
    },
  },
};
