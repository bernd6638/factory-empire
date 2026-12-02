import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  StringSelectMenuBuilder,
  type MessageCreateOptions,
} from 'discord.js';
import type { RolePanel } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../shared/prisma';
import { RpcError } from '../../shared/bus';
import { snowflake } from '../../shared/modules';
import { roleChanges } from '../../shared/community';
import type { BotContext, BotModule, ComponentInteraction } from '../core/types';
import { embed, hexToInt, success, truncate } from '../utils/embeds';
import { botCanManageRole, getSendableChannel } from '../utils/discord';
import { getGuild, parse } from './core';

interface PanelRole {
  roleId: string;
  label: string;
  emoji?: string;
  description?: string;
}

const BEHAVIOR_HINT: Record<string, string> = {
  toggle: 'Klicke, um eine Rolle zu erhalten – nochmal klicken entfernt sie.',
  unique: 'Du kannst nur **eine** dieser Rollen gleichzeitig haben.',
  add: 'Rollen werden nur hinzugefügt (nicht wieder entfernt).',
};

function rolesOf(p: RolePanel): PanelRole[] {
  return Array.isArray(p.roles) ? (p.roles as unknown as PanelRole[]) : [];
}

/** Baut die Panel-Nachricht (Buttons: max. 25 in 5 Reihen, Auswahlmenü: max. 25 Optionen). */
export function buildPanelMessage(p: RolePanel): Pick<MessageCreateOptions, 'embeds' | 'components'> {
  const roles = rolesOf(p);
  const e = embed(hexToInt(p.color)).setTitle(truncate(p.title, 256));
  const desc = [p.description, '', `-# ${BEHAVIOR_HINT[p.behavior] ?? ''}`].filter((x) => x !== null && x !== undefined).join('\n').trim();
  e.setDescription(truncate(desc || ' ', 4000)).setTimestamp(null);

  if (p.style === 'select') {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`rr:select:${p.id}`)
      .setPlaceholder('Rollen auswählen …')
      .setMinValues(0)
      .setMaxValues(p.behavior === 'unique' ? 1 : roles.length)
      .addOptions(roles.map((r) => ({ label: truncate(r.label, 100), value: r.roleId, emoji: r.emoji || undefined, description: r.description ? truncate(r.description, 100) : undefined })));
    return { embeds: [e], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
  }

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  roles.slice(0, 25).forEach((r, i) => {
    if (i % 5 === 0) rows.push(new ActionRowBuilder<ButtonBuilder>());
    const b = new ButtonBuilder().setCustomId(`rr:btn:${p.id}:${r.roleId}`).setLabel(truncate(r.label, 80)).setStyle(ButtonStyle.Secondary);
    if (r.emoji) b.setEmoji(r.emoji);
    rows[rows.length - 1]!.addComponents(b);
  });
  return { embeds: [e], components: rows };
}

async function applyChanges(i: ComponentInteraction, p: RolePanel, selected: string[], mode: 'click' | 'select', ctx: BotContext) {
  const roles = rolesOf(p);
  const ids = roles.map((r) => r.roleId);
  const manageable = ids.filter((r) => botCanManageRole(i.guild, r));
  const has = ids.filter((r) => i.member.roles.cache.has(r));
  const { add, remove } = roleChanges(p.behavior, ids, has, selected.filter((s) => ids.includes(s)), mode);
  const blocked = [...add, ...remove].filter((r) => !manageable.includes(r));
  if (blocked.length) throw new RpcError('MISSING_PERMISSIONS', `Der Bot kann ${blocked.map((r) => `<@&${r}>`).join(', ')} nicht vergeben – seine Rolle muss darüber stehen.`);
  if (remove.length) await i.member.roles.remove(remove, `Rollen-Panel #${p.id}`);
  if (add.length) await i.member.roles.add(add, `Rollen-Panel #${p.id}`);

  const { config } = await ctx.config.get(p.guildId, 'reactionroles');
  if (config.log && (add.length || remove.length)) {
    await ctx.logs.write({ guildId: p.guildId, category: 'roles', type: 'reactionRole', summary: `${i.user.username}: ${add.map((r) => `+${i.guild.roles.cache.get(r)?.name ?? r}`).concat(remove.map((r) => `−${i.guild.roles.cache.get(r)?.name ?? r}`)).join(', ')} (Rollen-Panel)`, actorId: i.user.id, targetId: i.user.id });
  }
  ctx.live(p.guildId, 'reactionroles.used', { panelId: p.id, userId: i.user.id, add, remove });

  const text = !add.length && !remove.length ? 'Keine Änderung.' : [add.length ? `Hinzugefügt: ${add.map((r) => `<@&${r}>`).join(', ')}` : '', remove.length ? `Entfernt: ${remove.map((r) => `<@&${r}>`).join(', ')}` : ''].filter(Boolean).join('\n');
  if (config.confirm || mode === 'select') await i.reply({ embeds: [success(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  else if (i.isButton()) await i.deferUpdate();
}

async function handleComponent(i: ComponentInteraction, args: string[], ctx: BotContext) {
  const [kind, rawId, roleId] = args;
  const id = Number(rawId);
  const p = Number.isInteger(id) ? await prisma.rolePanel.findUnique({ where: { id } }) : null;
  if (!p || p.guildId !== i.guildId) throw new RpcError('NOT_FOUND', 'Dieses Rollen-Panel existiert nicht mehr.');
  if (kind === 'btn' && i.isButton() && roleId) return applyChanges(i, p, [roleId], 'click', ctx);
  if (kind === 'select' && i.isStringSelectMenu()) {
    await applyChanges(i, p, i.values, 'select', ctx);
    // Auswahl im Menü zurücksetzen, damit es für alle wieder leer aussieht
    await i.message.edit(buildPanelMessage(p)).catch(() => undefined);
  }
}

const idInput = z.object({ guildId: snowflake, id: z.number().int() });

async function load(guildId: string, id: number) {
  const p = await prisma.rolePanel.findUnique({ where: { id } });
  if (!p || p.guildId !== guildId) throw new RpcError('NOT_FOUND', 'Rollen-Panel nicht gefunden.');
  return p;
}

export const reactionrolesModule: BotModule = {
  id: 'reactionroles',
  components: [{ prefix: 'rr', handle: handleComponent }],
  rpc: {
    /** Sendet das Panel neu oder aktualisiert die bestehende Nachricht. */
    async 'reactionroles.publish'(p, ctx) {
      const input = parse(idInput, p);
      const panel = await load(input.guildId, input.id);
      const guild = getGuild(ctx, panel.guildId);
      const problems = rolesOf(panel).filter((r) => !botCanManageRole(guild, r.roleId)).map((r) => guild.roles.cache.get(r.roleId)?.name ?? r.roleId);
      const ch = await getSendableChannel(guild, panel.channelId);
      if (!ch) throw new RpcError('MISSING_PERMISSIONS', 'Der Bot kann in diesem Kanal nicht schreiben.');
      const payload = buildPanelMessage(panel);
      if (panel.messageId) {
        const msg = await ch.messages.fetch(panel.messageId).catch(() => null);
        if (msg) {
          await msg.edit(payload);
          return { ...panel, warnings: problems };
        }
      }
      const msg = await ch.send(payload);
      const updated = await prisma.rolePanel.update({ where: { id: panel.id }, data: { messageId: msg.id } });
      return { ...updated, warnings: problems };
    },
    async 'reactionroles.unpublish'(p, ctx) {
      const input = parse(idInput, p);
      const panel = await load(input.guildId, input.id);
      if (panel.messageId) {
        const ch = await getSendableChannel(getGuild(ctx, panel.guildId), panel.channelId);
        const msg = ch ? await ch.messages.fetch(panel.messageId).catch(() => null) : null;
        await msg?.delete().catch(() => undefined);
      }
      return { ok: true };
    },
  },
};
