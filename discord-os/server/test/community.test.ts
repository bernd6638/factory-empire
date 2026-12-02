import { describe, expect, it } from 'vitest';
import {
  EMPTY_COUNTING,
  applyCount,
  captchaCode,
  electionInputSchema,
  evalMath,
  isReportDue,
  parseCount,
  percentChange,
  renderStatName,
  resolutionOutcome,
  roleChanges,
  tallyElection,
  voterHash,
  zonedParts,
} from '../src/shared/community';
import { emojiMatches } from '../src/bot/modules/starboard';
import { defaultModuleConfig } from '../src/shared/modules';

describe('geheime Stimmabgabe', () => {
  it('ist pro Wahl stabil, aber nicht zwischen Wahlen verknüpfbar', () => {
    const a = voterHash('k'.repeat(64), 'election:1', '123456789012345678');
    expect(a).toBe(voterHash('k'.repeat(64), 'election:1', '123456789012345678'));
    expect(a).not.toBe(voterHash('k'.repeat(64), 'election:2', '123456789012345678'));
    expect(a).not.toContain('123456789012345678');
    expect(a).toHaveLength(64);
  });
});

describe('Wahl-Auszählung', () => {
  const t = (n: number) => new Date(2026, 0, 1, 0, n);
  const cands = [
    { userId: 'a', createdAt: t(1) },
    { userId: 'b', createdAt: t(2) },
    { userId: 'c', createdAt: t(3) },
    { userId: 'd', createdAt: t(4) },
  ];

  it('wählt die Kandidaten mit den meisten Stimmen', () => {
    const r = tallyElection(cands, [{ candidateIds: ['a', 'b'] }, { candidateIds: ['b', 'c'] }, { candidateIds: ['b'] }], 2);
    expect(r.map((x) => [x.userId, x.votes, x.elected])).toEqual([
      ['b', 3, true],
      ['a', 1, true],
      ['c', 1, false],
      ['d', 0, false],
    ]);
  });

  it('frühere Kandidatur gewinnt bei Gleichstand, doppelte Stimmen zählen einfach', () => {
    const r = tallyElection(cands, [{ candidateIds: ['d', 'd', 'c'] }], 1);
    expect(r[0]).toMatchObject({ userId: 'c', votes: 1, elected: true });
    expect(r[1]).toMatchObject({ userId: 'd', votes: 1, elected: false });
  });

  it('ignoriert Stimmen für unbekannte Kandidaten und wählt niemanden ohne Stimme', () => {
    const r = tallyElection(cands, [{ candidateIds: ['zz'] }], 3);
    expect(r.every((x) => !x.elected && x.votes === 0)).toBe(true);
  });

  it('prüft Eingaben: Wiederholung muss länger als die Wahl sein', () => {
    const base = { title: 'RAD', channelId: '123456789012345678', nominationHours: 48, votingHours: 48 };
    expect(electionInputSchema.safeParse({ ...base, repeatDays: 3 }).success).toBe(false);
    expect(electionInputSchema.safeParse({ ...base, repeatDays: 90 }).success).toBe(true);
  });
});

describe('Beschlüsse', () => {
  it('einfache Mehrheit, Enthaltungen zählen nicht mit', () => {
    expect(resolutionOutcome({ yes: 3, no: 2, abstain: 10, quorum: 0, majority: 'simple' }).passed).toBe(true);
    expect(resolutionOutcome({ yes: 2, no: 2, abstain: 0, quorum: 0, majority: 'simple' }).passed).toBe(false);
  });
  it('Zwei-Drittel-Mehrheit', () => {
    expect(resolutionOutcome({ yes: 6, no: 3, abstain: 0, quorum: 0, majority: 'two_thirds' }).passed).toBe(true);
    expect(resolutionOutcome({ yes: 5, no: 3, abstain: 0, quorum: 0, majority: 'two_thirds' }).passed).toBe(false);
  });
  it('Quorum zählt Enthaltungen mit', () => {
    const r = resolutionOutcome({ yes: 2, no: 0, abstain: 1, quorum: 4, majority: 'simple' });
    expect(r).toMatchObject({ passed: false, quorumReached: false, total: 3 });
    expect(resolutionOutcome({ yes: 2, no: 0, abstain: 2, quorum: 4, majority: 'simple' }).passed).toBe(true);
  });
});

describe('Zähl-Kanal', () => {
  it('liest Zahlen und Rechnungen', () => {
    expect(parseCount('42', false)).toBe(42);
    expect(parseCount('42 lol', false)).toBe(42);
    expect(parseCount('hallo', true)).toBeNull();
    expect(parseCount('6*7', true)).toBe(42);
    expect(parseCount('6x7', true)).toBe(42);
    expect(parseCount('(2+3)*4', true)).toBe(20);
    expect(parseCount('6*7', false)).toBeNull();
    expect(parseCount('7/2', true)).toBeNull();
    expect(parseCount('1/0', true)).toBeNull();
  });
  it('Rechenparser ist sicher (kein eval)', () => {
    expect(evalMath('2+3*4')).toBe(14);
    expect(evalMath('process.exit()')).toBeNull();
    expect(evalMath('2+')).toBeNull();
    expect(evalMath('-(3)+5')).toBe(2);
  });
  const opts = { allowSameUserTwice: false, resetOnFail: true };
  it('zählt richtig hoch und merkt sich den Rekord', () => {
    let s = EMPTY_COUNTING;
    for (const [u, n] of [['a', 1], ['b', 2], ['a', 3]] as const) {
      const r = applyCount(s, u, n, opts);
      expect(r.ok).toBe(true);
      s = r.state;
    }
    expect(s).toMatchObject({ current: 3, highscore: 3, total: 3, lastUserId: 'a' });
  });
  it('setzt bei Fehlern zurück und verbietet Doppelzählen', () => {
    const s = { ...EMPTY_COUNTING, current: 5, highscore: 5, lastUserId: 'a' };
    const twice = applyCount(s, 'a', 6, opts);
    expect(twice).toMatchObject({ ok: false, reason: 'twice' });
    expect(twice.state.current).toBe(0);
    expect(twice.state.highscore).toBe(5);
    const wrong = applyCount(s, 'b', 9, { ...opts, resetOnFail: false });
    expect(wrong).toMatchObject({ ok: false, reason: 'wrong', expected: 6 });
    expect(wrong.state.current).toBe(5);
  });
});

describe('Reaktionsrollen', () => {
  const panel = ['r1', 'r2', 'r3'];
  it('Umschalten', () => {
    expect(roleChanges('toggle', panel, [], ['r1'], 'click')).toEqual({ add: ['r1'], remove: [] });
    expect(roleChanges('toggle', panel, ['r1'], ['r1'], 'click')).toEqual({ add: [], remove: ['r1'] });
  });
  it('Nur eine Rolle', () => {
    expect(roleChanges('unique', panel, ['r1'], ['r2'], 'click')).toEqual({ add: ['r2'], remove: ['r1'] });
    expect(roleChanges('unique', panel, ['r1', 'r3'], ['r2'], 'select')).toEqual({ add: ['r2'], remove: ['r1', 'r3'] });
  });
  it('Nur hinzufügen entfernt nie', () => {
    expect(roleChanges('add', panel, ['r1'], ['r1'], 'click')).toEqual({ add: [], remove: [] });
    expect(roleChanges('add', panel, ['r1'], ['r2'], 'select')).toEqual({ add: ['r2'], remove: [] });
  });
  it('Auswahlmenü gleicht die Auswahl ab', () => {
    expect(roleChanges('toggle', panel, ['r1', 'r2'], ['r2', 'r3'], 'select')).toEqual({ add: ['r3'], remove: ['r1'] });
  });
});

describe('Statistik & Wochenbericht', () => {
  it('füllt Vorlagen und kürzt auf 100 Zeichen', () => {
    expect(renderStatName('👥 Mitglieder: {members}', { members: 1234 })).toBe('👥 Mitglieder: 1.234');
    expect(renderStatName('{unknown}', {})).toBe('{unknown}');
    expect(renderStatName('x'.repeat(150), {})).toHaveLength(100);
  });
  it('erkennt den Zeitpunkt in der Zeitzone und sendet nur einmal pro Tag', () => {
    // Sonntag, 6. Dez. 2026, 17:30 UTC = 18:30 in Berlin
    const now = new Date(Date.UTC(2026, 11, 6, 17, 30));
    expect(zonedParts(now, 'Europe/Berlin')).toMatchObject({ weekday: 0, hour: 18 });
    const first = isReportDue(now, { weekday: 0, hour: 18 }, 'Europe/Berlin', null);
    expect(first.due).toBe(true);
    expect(isReportDue(now, { weekday: 0, hour: 18 }, 'Europe/Berlin', first.key).due).toBe(false);
    expect(isReportDue(now, { weekday: 1, hour: 18 }, 'Europe/Berlin', null).due).toBe(false);
  });
  it('Prozentänderung', () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(5, 0)).toBeNull();
  });
});

describe('Sonstiges', () => {
  it('Captcha-Codes sind gut lesbar', () => {
    for (let i = 0; i < 50; i++) expect(captchaCode()).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
  });
  it('Starboard-Emoji (Unicode und eigene Emojis)', () => {
    expect(emojiMatches('⭐', { id: null, name: '⭐' })).toBe(true);
    expect(emojiMatches('⭐', { id: null, name: '🌟' })).toBe(false);
    expect(emojiMatches('<:gold:123456789012345678>', { id: '123456789012345678', name: 'gold' })).toBe(true);
    expect(emojiMatches('<:gold:123456789012345678>', { id: null, name: 'gold' })).toBe(false);
  });
  it('neue Module haben gültige Standardwerte', () => {
    expect(defaultModuleConfig('elections').showTurnout).toBe(true);
    expect(defaultModuleConfig('verification').panel.buttonLabel).toBe('Verifizieren');
    expect(defaultModuleConfig('starboard').threshold).toBe(3);
    expect(defaultModuleConfig('counting').resetOnFail).toBe(true);
    expect(defaultModuleConfig('serverstats').weeklyReport.timezone).toBe('Europe/Berlin');
    expect(defaultModuleConfig('reactionroles').confirm).toBe(true);
  });
});
