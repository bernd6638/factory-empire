import { describe, expect, it } from 'vitest';
import { NOTICE_EVENT_TYPES, NOTICE_KIND_KEYS, DEFAULT_PUSH_KINDS, toNotice } from '../src/shared/notices';
import { periodKey, periodRange, personality, previousPeriod } from '../src/shared/recap';

describe('Benachrichtigungen', () => {
  it('wandelt relevante Ereignisse um', () => {
    expect(toNotice('raid', { joins: 12, intervalSeconds: 10, lockdownMinutes: 5 })).toMatchObject({ kind: 'raid', link: 'moderation' });
    expect(toNotice('ticket.created', { number: 7, id: 3, subject: 'Hilfe' })).toMatchObject({ kind: 'ticket', title: 'Neues Ticket #7', link: 'tickets?ticket=3' });
    expect(toNotice('staff.application', { isNew: true, username: 'Max', form: 'Team' })).toMatchObject({ kind: 'application', body: 'Max – Team' });
    expect(toNotice('suggestion.new', { number: 2, username: 'Lea', content: 'Mehr Emojis' })).toMatchObject({ kind: 'suggestion', body: 'Lea: Mehr Emojis' });
    expect(toNotice('election.updated', { ended: true, title: 'RAD-Wahl', winnerNames: ['A', 'B'] })).toMatchObject({ kind: 'election', body: 'Gewählt: A, B' });
  });
  it('ignoriert Unwichtiges', () => {
    expect(toNotice('giveaway.updated', { ended: false })).toBeNull();
    expect(toNotice('staff.application', { status: 'PENDING' })).toBeNull();
    expect(toNotice('election.updated', { status: 'VOTING' })).toBeNull();
    expect(toNotice('stats.tick', {})).toBeNull();
    expect(toNotice('ticket.updated', { status: 'OPEN', number: 1 })).toBeNull();
    expect(toNotice('raid', null)).toBeNull();
  });
  it('Standard: wirklich alle Arten', () => {
    expect(DEFAULT_PUSH_KINDS).toEqual(NOTICE_KIND_KEYS);
    expect(NOTICE_EVENT_TYPES).toContain('raid');
    expect(NOTICE_EVENT_TYPES).toContain('log');
  });
  it('jede Bot-Aktion wird gemeldet', () => {
    expect(toNotice('member.join', { displayName: 'Max', memberCount: 112 })).toMatchObject({ kind: 'members', body: 'Max ist beigetreten (112 Mitglieder)' });
    expect(toNotice('level.up', { username: 'Lea', level: 5 })).toMatchObject({ kind: 'community', body: 'Lea ist jetzt Level 5' });
    expect(toNotice('automation.run', { name: 'Begrüßung' })).toMatchObject({ kind: 'automation' });
    expect(toNotice('automation.run', { name: 'x', error: 'kaputt' })).toMatchObject({ kind: 'system' });
    expect(toNotice('ticket.updated', { status: 'CLOSED', number: 4 })).toMatchObject({ kind: 'ticket', title: 'Ticket #4 geschlossen' });
    expect(toNotice('poll.updated', { status: 'ENDED' })).toMatchObject({ kind: 'election' });
    expect(toNotice('log', { category: 'messages', type: 'message_delete', summary: 'Nachricht von Max gelöscht' })).toMatchObject({ kind: 'log', body: 'Nachricht von Max gelöscht' });
    expect(toNotice('log', { category: 'server', type: 'bot_message', summary: 'Nachricht als Bot gesendet' })).toMatchObject({ kind: 'log' });
  });
  it('keine doppelten Meldungen aus dem Protokoll', () => {
    for (const type of ['BAN', 'mod_action', 'member_join', 'giveaway', 'election', 'automod', 'raid']) expect(toNotice('log', { category: 'moderation', type, summary: 'x' })).toBeNull();
  });
});

describe('Rückblick-Zeiträume', () => {
  it('Vormonat und Vorjahr', () => {
    expect(previousPeriod('month', new Date('2026-12-01T10:00:00Z'))).toEqual({ kind: 'month', year: 2026, month: 11 });
    expect(previousPeriod('month', new Date('2027-01-01T10:00:00Z'))).toEqual({ kind: 'month', year: 2026, month: 12 });
    expect(previousPeriod('year', new Date('2027-01-01T10:00:00Z'))).toEqual({ kind: 'year', year: 2026 });
  });
  it('Grenzen und Schlüssel', () => {
    const r = periodRange({ kind: 'month', year: 2026, month: 3 });
    expect(r.label).toBe('März 2026');
    expect(r.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(r.prevStart.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(periodKey({ kind: 'month', year: 2026, month: 3 })).toBe('month:2026-03');
    expect(periodKey({ kind: 'year', year: 2026 })).toBe('year:2026');
  });
  it('Server-Charakter nach Uhrzeit', () => {
    expect(personality(23).title).toBe('Nachteulen');
    expect(personality(2).title).toBe('Nachteulen');
    expect(personality(7).title).toBe('Frühaufsteher');
    expect(personality(20).title).toBe('Feierabend-Gang');
    expect(personality(null).title).toBe('Ruhiger Server');
  });
});
