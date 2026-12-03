import { describe, expect, it } from 'vitest';
import { defaultPing, hasPing, itemPing, legacyRole, mergePings, pingAllowed, pingSchema, pingText, toPing, withPing } from '../src/shared/ping';
import { defaultModuleConfig } from '../src/shared/modules';
import { actionSchema } from '../src/shared/automation';

const R1 = '100000000000000001';
const R2 = '100000000000000002';
const U1 = '200000000000000001';

describe('Pings', () => {
  it('Text und erlaubte Erwähnungen passen genau zur Auswahl', () => {
    const p = { roleIds: [R1, R2], userIds: [U1], everyone: 'here' as const };
    expect(pingText(p)).toBe(`@here <@&${R1}> <@&${R2}> <@${U1}>`);
    expect(pingAllowed(p)).toEqual({ parse: ['everyone'], roles: [R1, R2], users: [U1] });
    expect(pingAllowed({ roleIds: [], userIds: [], everyone: 'none' }, { users: [U1] })).toEqual({ parse: [], roles: [], users: [U1] });
  });
  it('leere Auswahl pingt niemanden', () => {
    const p = pingSchema.parse({});
    expect(hasPing(p)).toBe(false);
    expect(pingText(p)).toBe('');
    expect(withPing(p, 'Hallo')).toBe('Hallo');
    expect(withPing(p, '')).toBeUndefined();
  });
  it('setzt Pings vor den Text', () => {
    const p = { roleIds: [R1], userIds: [], everyone: 'none' as const };
    expect(withPing(p, 'Kurz')).toBe(`<@&${R1}> Kurz`);
    expect(withPing(p, 'Zeile 1\nZeile 2')).toBe(`<@&${R1}>\nZeile 1\nZeile 2`);
  });
  it('führt mehrere Quellen zusammen, @everyone gewinnt', () => {
    const m = mergePings({ roleIds: [R1], everyone: 'here' }, { roleIds: [R1, R2], userIds: [U1], everyone: 'everyone' }, null);
    expect(m).toEqual({ roleIds: [R1, R2], userIds: [U1], everyone: 'everyone' });
    expect(defaultPing({ pingRoleId: R1, ping: { roleIds: [R2], userIds: [], everyone: 'none' } }).roleIds).toEqual([R1, R2]);
    expect(legacyRole(null)).toBeNull();
  });
  it('alte Einträge ohne Auswahl nutzen den Modul-Standard, neue ihre eigene (auch „niemand“)', () => {
    const fallback = { roleIds: [R1], userIds: [], everyone: 'none' as const };
    expect(itemPing({}, fallback)).toEqual(fallback);
    expect(itemPing({ roleIds: [], userIds: [], everyone: 'none' }, fallback)).toEqual({ roleIds: [], userIds: [], everyone: 'none' });
    expect(itemPing({ roleIds: [R2], everyone: 'here' }, fallback)).toEqual({ roleIds: [R2], userIds: [], everyone: 'here' });
    expect(toPing({ roleIds: ['kaputt'] })).toEqual({ roleIds: [], userIds: [], everyone: 'none' });
  });
  it('Einstellungen und Automatisierungen haben den Ping mit Standardwerten', () => {
    expect(defaultModuleConfig('tickets').ping).toEqual({ roleIds: [], userIds: [], everyone: 'none' });
    expect(defaultModuleConfig('tickets').categories[0]!.ping.everyone).toBe('none');
    expect(defaultModuleConfig('giveaways').ping.roleIds).toEqual([]);
    // Bestehende Regeln ohne „ping“ bleiben gültig
    const a = actionSchema.parse({ type: 'SEND_MESSAGE', content: 'Hi' });
    expect(a.type === 'SEND_MESSAGE' && a.ping).toEqual({ roleIds: [], userIds: [], everyone: 'none' });
  });
});
