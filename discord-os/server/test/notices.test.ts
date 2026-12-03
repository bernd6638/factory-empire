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
    expect(toNotice('staff.application', { status: 'ACCEPTED' })).toBeNull();
    expect(toNotice('election.updated', { status: 'VOTING' })).toBeNull();
    expect(toNotice('automation.run', { name: 'x' })).toBeNull();
    expect(toNotice('stats.tick', {})).toBeNull();
    expect(toNotice('raid', null)).toBeNull();
  });
  it('Standard-Push ohne Auto-Mod, alle Arten bekannt', () => {
    expect(DEFAULT_PUSH_KINDS).not.toContain('automod');
    for (const k of DEFAULT_PUSH_KINDS) expect(NOTICE_KIND_KEYS).toContain(k);
    expect(NOTICE_EVENT_TYPES).toContain('raid');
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
