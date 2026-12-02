import { describe, expect, it } from 'vitest';
import {
  applicationFormSchema,
  approval,
  containsThanks,
  extractYoutubeChannelId,
  findUsedInvite,
  inviteStats,
  newFeedItems,
  parseFeed,
  planRestore,
  pollInputSchema,
  reachedRewards,
  renderFeedTemplate,
  repCooldownError,
  resolveFeedSource,
  shiftMinutes,
  tallyPoll,
  togglePollChoice,
  type BackupData,
} from '../src/shared/engage';
import { defaultModuleConfig } from '../src/shared/modules';

describe('Vorschläge & Umfragen', () => {
  it('Zustimmung in Prozent', () => {
    expect(approval(3, 1)).toBe(75);
    expect(approval(0, 0)).toBeNull();
  });
  it('zählt Umfragen pro Teilnehmer', () => {
    const t = tallyPoll(3, [{ choices: [0, 1] }, { choices: [1] }, { choices: [1, 1, 9] }]);
    expect(t.counts).toEqual([1, 3, 0]);
    expect(t.voters).toBe(3);
    expect(t.percents).toEqual([33, 100, 0]);
  });
  it('Einfach- und Mehrfachauswahl', () => {
    expect(togglePollChoice([], 1, 1).choices).toEqual([1]);
    expect(togglePollChoice([1], 2, 1).choices).toEqual([2]);
    expect(togglePollChoice([1], 1, 1).choices).toEqual([]);
    expect(togglePollChoice([0], 2, 2).choices).toEqual([0, 2]);
    expect(togglePollChoice([0, 2], 1, 2).error).toBeTruthy();
    expect(togglePollChoice([0, 2], 2, 2).choices).toEqual([0]);
  });
  it('prüft Umfrage-Eingaben', () => {
    const base = { channelId: '123456789012345678', question: 'Pizza?', options: [{ label: 'Ja' }, { label: 'Nein' }] };
    expect(pollInputSchema.safeParse(base).success).toBe(true);
    expect(pollInputSchema.safeParse({ ...base, maxChoices: 3 }).success).toBe(false);
    expect(pollInputSchema.safeParse({ ...base, options: [{ label: 'x' }] }).success).toBe(false);
  });
});

describe('Reputation', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const h = (n: number) => new Date(now.getTime() - n * 3_600_000);
  it('Wartezeiten', () => {
    const cfg = { cooldownHours: 12, sameTargetHours: 24 };
    expect(repCooldownError(null, null, cfg, now)).toBeNull();
    expect(repCooldownError(h(2), null, cfg, now)).toMatch(/erst/);
    expect(repCooldownError(h(13), h(13), cfg, now)).toMatch(/Dieser Person/);
    expect(repCooldownError(h(13), h(25), cfg, now)).toBeNull();
  });
  it('erkennt Danke als eigenes Wort', () => {
    const words = ['danke', 'thx'];
    expect(containsThanks('Danke <@123456789012345678>!', words)).toBe(true);
    expect(containsThanks('thx bro', words)).toBe(true);
    expect(containsThanks('undankbar', words)).toBe(false);
  });
  it('Belohnungen', () => {
    expect(reachedRewards([{ rep: 5, roleId: 'a' }, { rep: 20, roleId: 'b' }], 'rep', 10)).toEqual(['a']);
  });
});

describe('Einladungen', () => {
  it('findet die benutzte Einladung', () => {
    const before = new Map([['abc', { uses: 1, maxUses: 0, inviterId: 'u1' }], ['xyz', { uses: 5, maxUses: 0, inviterId: 'u2' }]]);
    const after = new Map([['abc', { uses: 2, inviterId: 'u1' }], ['xyz', { uses: 5, inviterId: 'u2' }]]);
    expect(findUsedInvite(before, after)).toEqual({ code: 'abc', inviterId: 'u1' });
  });
  it('erkennt verschwundene Einmal-Einladungen und ist bei Mehrdeutigkeit vorsichtig', () => {
    const before = new Map([['one', { uses: 0, maxUses: 1, inviterId: 'u3' }]]);
    expect(findUsedInvite(before, new Map())).toEqual({ code: 'one', inviterId: 'u3' });
    const b2 = new Map([['a', { uses: 0, maxUses: 0, inviterId: 'x' }], ['b', { uses: 0, maxUses: 0, inviterId: 'y' }]]);
    expect(findUsedInvite(b2, new Map([['a', { uses: 1, inviterId: 'x' }], ['b', { uses: 1, inviterId: 'y' }]]))).toBeNull();
  });
  it('Statistik: gegangen und neue Konten zählen nicht', () => {
    expect(inviteStats([{ leftAt: null, fake: false }, { leftAt: new Date(), fake: false }, { leftAt: null, fake: true }])).toEqual({ total: 3, left: 1, fake: 1, net: 1 });
  });
});

describe('Team-Manager', () => {
  it('Formular: höchstens 5 Fragen (Discord-Limit)', () => {
    const q = { label: 'Warum?' };
    expect(applicationFormSchema.safeParse({ name: 'Team', questions: [q] }).success).toBe(true);
    expect(applicationFormSchema.safeParse({ name: 'Team', questions: Array(6).fill(q) }).success).toBe(false);
  });
  it('Schichtdauer wird gekappt', () => {
    const start = new Date('2026-01-01T10:00:00Z');
    expect(shiftMinutes(start, new Date('2026-01-01T11:30:00Z'), 12)).toBe(90);
    expect(shiftMinutes(start, new Date('2026-01-03T10:00:00Z'), 12)).toBe(720);
  });
});

describe('Backup', () => {
  const data: BackupData = {
    version: 1,
    guild: { name: 'X', verificationLevel: 0, explicitContentFilter: 0, defaultMessageNotifications: 0, afkTimeout: 300, afkChannel: null, systemChannel: null },
    roles: [
      { id: '1', name: '@everyone', color: 0, hoist: false, mentionable: false, permissions: '0', position: 0 },
      { id: '2', name: 'RAD', color: 0, hoist: true, mentionable: false, permissions: '0', position: 2 },
      { id: '3', name: 'Mitglied', color: 0, hoist: false, mentionable: false, permissions: '0', position: 1 },
    ],
    channels: [
      { id: '10', name: 'Allgemein', type: 4, parent: null, position: 0, topic: null, nsfw: false, rateLimit: 0, bitrate: null, userLimit: null, overwrites: [] },
      { id: '11', name: 'chat', type: 0, parent: 'Allgemein', position: 0, topic: null, nsfw: false, rateLimit: 0, bitrate: null, userLimit: null, overwrites: [] },
      { id: '12', name: 'rad-abstimmung', type: 0, parent: 'Allgemein', position: 1, topic: null, nsfw: false, rateLimit: 0, bitrate: null, userLimit: null, overwrites: [] },
    ],
    modules: [],
  };
  it('legt nur Fehlendes an und löscht nichts', () => {
    const plan = planRestore(data, { roles: [{ name: '@everyone' }, { name: 'Mitglied' }], channels: [{ name: 'Allgemein', type: 4, parentName: null }, { name: 'chat', type: 0, parentName: 'Allgemein' }] });
    expect(plan.createRoles.map((r) => r.name)).toEqual(['RAD']);
    expect(plan.createCategories).toHaveLength(0);
    expect(plan.createChannels.map((c) => c.name)).toEqual(['rad-abstimmung']);
  });
});

describe('Social Feed', () => {
  it('löst Quellen auf', () => {
    expect(resolveFeedSource('youtube', 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv').url).toContain('channel_id=UCabcdefghijklmnopqrstuv');
    expect(resolveFeedSource('youtube', 'youtube.com/@MrBeast')).toMatchObject({ needsLookup: true, label: '@MrBeast' });
    expect(resolveFeedSource('reddit', 'r/de').url).toBe('https://www.reddit.com/r/de/new/.rss');
    expect(resolveFeedSource('github', 'https://github.com/nodejs/node').url).toBe('https://github.com/nodejs/node/releases.atom');
    expect(() => resolveFeedSource('rss', 'file:///etc/passwd')).toThrow();
    expect(() => resolveFeedSource('youtube', 'hallo')).toThrow();
  });
  it('findet YouTube-Kanal-IDs in der Seite', () => {
    expect(extractYoutubeChannelId('..."externalId":"UCabcdefghijklmnopqrstuv",...')).toBe('UCabcdefghijklmnopqrstuv');
  });
  it('liest RSS', () => {
    const xml = `<?xml version="1.0"?><rss><channel><title>News &amp; mehr</title>
      <item><title><![CDATA[Zweiter Artikel]]></title><link>https://ex.com/2</link><guid>2</guid><pubDate>Tue, 01 Dec 2026</pubDate></item>
      <item><title>Erster &#8211; Artikel</title><link>https://ex.com/1</link><guid>1</guid></item></channel></rss>`;
    const f = parseFeed(xml);
    expect(f.title).toBe('News & mehr');
    expect(f.items.map((i) => i.id)).toEqual(['2', '1']);
    expect(f.items[1]!.title).toBe('Erster – Artikel');
  });
  it('liest Atom (YouTube)', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Kanal</title>
      <entry><id>yt:video:abc</id><title>Mein Video</title><link rel="alternate" href="https://www.youtube.com/watch?v=abc"/><author><name>Felix</name></author><published>2026-12-01T10:00:00Z</published><media:thumbnail url="https://i.ytimg.com/vi/abc/hq.jpg"/></entry></feed>`;
    const f = parseFeed(xml);
    expect(f.items[0]).toMatchObject({ id: 'yt:video:abc', title: 'Mein Video', url: 'https://www.youtube.com/watch?v=abc', author: 'Felix', thumbnail: 'https://i.ytimg.com/vi/abc/hq.jpg' });
  });
  it('postet nur Neues, älteste zuerst, begrenzt', () => {
    const items = ['5', '4', '3', '2', '1'].map((id) => ({ id, title: id, url: '', author: null, published: null, thumbnail: null }));
    expect(newFeedItems(items, ['2', '1'], 2).map((i) => i.id)).toEqual(['4', '5']);
    expect(renderFeedTemplate('{title}\\n{url}', { ...items[0]!, url: 'https://x' }, null)).toBe('5\nhttps://x');
  });
  it('Standardwerte der neuen Module', () => {
    expect(defaultModuleConfig('backup').autoDays).toBe(7);
    expect(defaultModuleConfig('reputation').thanksWords).toContain('danke');
    expect(defaultModuleConfig('invites').fakeAccountDays).toBe(7);
    expect(defaultModuleConfig('feeds').intervalMinutes).toBe(10);
    expect(defaultModuleConfig('staff').autoEndHours).toBe(12);
    expect(defaultModuleConfig('suggestions').threads).toBe(true);
    expect(defaultModuleConfig('polls').creatorRoleIds).toEqual([]);
  });
});
