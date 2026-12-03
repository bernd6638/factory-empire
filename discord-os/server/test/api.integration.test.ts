/**
 * End-to-End-Test der API: echte Express-App, PostgreSQL, Redis, Session-Cookie,
 * simulierter Bot (RPC über Redis) und WebSocket-Live-Events.
 * Ausführen mit: INTEGRATION=1 npm test
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = process.env.INTEGRATION === '1';

describe.skipIf(!run)('API (End-to-End)', () => {
  const guildId = '910000000000000001';
  const ownerId = '910000000000000099';
  const outsiderGuild = '910000000000000002';
  let base = '';
  let cookie = '';
  let server: Server;
  let stopWs: () => void;
  let fakeBot: import('../src/shared/bus').Bus;
  let prisma: typeof import('../src/shared/prisma').prisma;
  let redis: typeof import('../src/shared/redis').redis;

  const req = async (method: string, path: string, body?: unknown, opts: { csrf?: boolean; auth?: boolean } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.csrf === false ? {} : { 'X-Requested-With': 'DiscordOS' }),
        ...(opts.auth === false ? {} : { Cookie: cookie }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  beforeAll(async () => {
    const { env } = await import('../src/shared/env');
    const e = env();
    prisma = (await import('../src/shared/prisma')).prisma;
    redis = (await import('../src/shared/redis')).redis;
    const { Bus, BOT_STATUS_KEY } = await import('../src/shared/bus');
    const { encrypt } = await import('../src/shared/crypto');
    const { createApp } = await import('../src/api/index');
    const { attachWebSocket } = await import('../src/api/ws');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const signature = require('cookie-signature') as { sign: (v: string, s: string) => string };

    await prisma.guild.deleteMany({ where: { id: guildId } });
    await prisma.guild.create({ data: { id: guildId, name: 'E2E-Server', memberCount: 42 } });
    await prisma.auditLog.deleteMany({ where: { guildId } });

    // Angemeldete Session direkt in Redis anlegen (statt Discord-OAuth)
    const sid = `e2e-${Date.now()}`;
    await redis().set(
      `dos:sess:${sid}`,
      JSON.stringify({
        cookie: { originalMaxAge: 3600000, expires: new Date(Date.now() + 3600000).toISOString(), httpOnly: true, path: '/', sameSite: 'lax' },
        user: { id: ownerId, username: 'tester', globalName: 'Tester', avatar: null },
        tokens: encrypt(JSON.stringify({ a: 'x', r: 'y' }), e.ENCRYPTION_KEY),
        tokenExpiresAt: Date.now() + 3600000,
      }),
      'EX',
      3600,
    );
    cookie = `dos.sid=${encodeURIComponent(`s:${signature.sign(sid, e.SESSION_SECRET)}`)}`;
    // Serverliste des Nutzers vorbelegen: Besitzer von guildId, ohne Rechte auf outsiderGuild
    await redis().set(
      `dos:userguilds:${ownerId}`,
      JSON.stringify([
        { id: guildId, name: 'E2E-Server', icon: null, owner: true, permissions: '0' },
        { id: outsiderGuild, name: 'Fremd', icon: null, owner: false, permissions: '0' },
      ]),
      'EX',
      600,
    );

    // Simulierter Bot
    await redis().set(BOT_STATUS_KEY, JSON.stringify({ online: true, ping: 42 }), 'EX', 600);
    fakeBot = new Bus('e2e-bot');
    await fakeBot.serveRpc(async (method, params) => {
      if (method === 'guild.info') return { id: params.guildId, name: 'E2E-Server', memberCount: 42, botMissing: [] };
      if (method === 'guild.roles') return [{ id: guildId, name: '@everyone' }];
      if (method === 'mod.action') return { caseNumber: 1, type: params.type, userId: params.userId };
      if (method === 'guild.member') return null;
      if (method === 'giveaway.publish') {
        const g = await prisma.giveaway.update({ where: { id: params.id }, data: { status: 'ACTIVE', messageId: '910000000000000999' } });
        return { id: g.id, status: g.status };
      }
      if (method === 'election.publish') return prisma.election.update({ where: { id: params.id }, data: { messageId: '910000000000000901' } });
      if (method === 'election.refresh') return { ok: true };
      if (method === 'resolution.publish') return prisma.resolution.update({ where: { id: params.id }, data: { messageId: '910000000000000902' } });
      if (method === 'reactionroles.publish') return { ...(await prisma.rolePanel.update({ where: { id: params.id }, data: { messageId: '910000000000000903' } })), warnings: [] };
      if (method === 'reactionroles.unpublish') return { ok: true };
      if (method === 'poll.publish') return prisma.poll.update({ where: { id: params.id }, data: { messageId: '910000000000000904' } });
      if (method === 'staff.publishForm') return prisma.applicationForm.update({ where: { id: params.id }, data: { messageId: '910000000000000905' } });
      if (method === 'staff.unpublishForm' || method === 'staff.notifyTask') return { ok: true };
      if (method === 'invites.status') return { canTrack: true, cached: 3 };
      if (method === 'message.send') return { messageId: '910000000000000123', url: 'https://discord.com/channels/x' };
      throw new Error(`unerwartet: ${method}`);
    });

    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    stopWs = attachWebSocket(server);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    stopWs?.();
    server?.close();
    await fakeBot?.close();
    await prisma.automation.deleteMany({ where: { guildId } });
    await prisma.giveaway.deleteMany({ where: { guildId } });
    await prisma.election.deleteMany({ where: { guildId } });
    await prisma.resolution.deleteMany({ where: { guildId } });
    await prisma.rolePanel.deleteMany({ where: { guildId } });
    await prisma.poll.deleteMany({ where: { guildId } });
    await prisma.suggestion.deleteMany({ where: { guildId } });
    await prisma.applicationForm.deleteMany({ where: { guildId } });
    await prisma.staffTask.deleteMany({ where: { guildId } });
    await prisma.inviteJoin.deleteMany({ where: { guildId } });
    await prisma.reputationLog.deleteMany({ where: { guildId } });
    await prisma.pushSubscription.deleteMany({ where: { userId: ownerId } });
    await prisma.guildStatHour.deleteMany({ where: { guildId } });
    await prisma.memberDailyStat.deleteMany({ where: { guildId } });
    await prisma.memberProfile.deleteMany({ where: { guildId } });
    await prisma.shopItem.deleteMany({ where: { guildId } });
    await prisma.guild.deleteMany({ where: { id: guildId } });
    await prisma.dashboardPermission.deleteMany({ where: { guildId } });
    await prisma.auditLog.deleteMany({ where: { guildId } });
    await prisma.$disconnect();
    await redis().quit();
  });

  it('verweigert Zugriff ohne Anmeldung und ohne CSRF-Header', async () => {
    expect((await req('GET', '/guilds', undefined, { auth: false })).status).toBe(401);
    expect((await req('PUT', `/guilds/${guildId}/modules/leveling`, { enabled: true }, { csrf: false })).status).toBe(403);
  });

  it('liefert Profil, Serverliste und Serverdetails', async () => {
    const me = await req('GET', '/auth/me');
    expect(me.body.username).toBe('tester');
    const guilds = await req('GET', '/guilds');
    expect(guilds.body).toHaveLength(1); // fremder Server ohne Rechte wird ausgeblendet
    expect(guilds.body[0]).toMatchObject({ id: guildId, botPresent: true, access: 'OWNER' });
    const detail = await req('GET', `/guilds/${guildId}`);
    expect(detail.body.live.name).toBe('E2E-Server');
    expect(detail.body.modules.moderation).toBe(true);
  });

  it('verweigert Server ohne Berechtigung', async () => {
    await prisma.guild.upsert({ where: { id: outsiderGuild }, create: { id: outsiderGuild, name: 'Fremd' }, update: {} });
    expect((await req('GET', `/guilds/${outsiderGuild}/overview`)).status).toBe(403);
    await prisma.guild.delete({ where: { id: outsiderGuild } });
  });

  it('speichert Modul-Einstellungen dauerhaft und validiert sie', async () => {
    const bad = await req('PUT', `/guilds/${guildId}/modules/leveling`, { config: { xpMin: -5 } });
    expect(bad.status).toBe(400);
    const cfg = (await req('GET', `/guilds/${guildId}/modules/leveling`)).body.config;
    cfg.xpMin = 7;
    const ok = await req('PUT', `/guilds/${guildId}/modules/leveling`, { config: cfg, enabled: false });
    expect(ok.status).toBe(200);
    const row = await prisma.guildModule.findUnique({ where: { guildId_moduleKey: { guildId, moduleKey: 'leveling' } } });
    expect(row?.enabled).toBe(false);
    expect((row?.config as { xpMin: number }).xpMin).toBe(7);
  });

  it('Automatisierungen: Anlegen mit Zeitplan, Umschalten, Löschen', async () => {
    const created = await req('POST', `/guilds/${guildId}/automations`, {
      name: 'Wochenbericht',
      trigger: 'SCHEDULE',
      triggerConfig: { cron: '0 9 * * 1' },
      actions: [{ type: 'SEND_MESSAGE', channelId: '910000000000000050', content: 'Neue Woche!' }],
    });
    expect(created.status).toBe(201);
    expect(new Date(created.body.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    const invalid = await req('POST', `/guilds/${guildId}/automations`, { name: 'X', trigger: 'SCHEDULE', triggerConfig: { cron: 'quatsch kein cron' }, actions: [{ type: 'DELETE_MESSAGE' }] });
    expect(invalid.status).toBe(400);
    expect((await req('POST', `/guilds/${guildId}/automations/${created.body.id}/toggle`)).body.enabled).toBe(false);
    expect((await req('DELETE', `/guilds/${guildId}/automations/${created.body.id}`)).status).toBe(200);
  });

  it('Economy-Shop: CRUD', async () => {
    const item = await req('POST', `/guilds/${guildId}/economy/shop`, { name: 'VIP-Pass', price: 500, emoji: '⭐' });
    expect(item.status).toBe(201);
    expect((await req('POST', `/guilds/${guildId}/economy/shop`, { name: 'VIP-Pass', price: 1 })).status).toBe(409);
    expect((await req('PATCH', `/guilds/${guildId}/economy/shop/${item.body.id}`, { price: 750 })).body.price).toBe(750);
    expect((await req('GET', `/guilds/${guildId}/economy/shop`)).body).toHaveLength(1);
    expect((await req('DELETE', `/guilds/${guildId}/economy/shop/${item.body.id}`)).status).toBe(200);
  });

  it('Moderationsaktion wird an den Bot weitergeleitet', async () => {
    const res = await req('POST', `/guilds/${guildId}/moderation/actions`, { type: 'WARN', userId: '910000000000000077', reason: 'Test' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ caseNumber: 1, type: 'WARN' });
  });

  it('Nachricht als Bot senden', async () => {
    const res = await req('POST', `/guilds/${guildId}/messages`, { channelId: '910000000000000050', payload: { content: 'Hallo!' } });
    expect(res.status).toBe(201);
    expect(res.body.messageId).toBe('910000000000000123');
    expect((await req('POST', `/guilds/${guildId}/messages`, { channelId: 'kein-kanal', payload: {} })).status).toBe(400);
  });

  it('Giveaways: Erstellen, Statistik, Nachweis der Ziehung', async () => {
    const created = await req('POST', `/guilds/${guildId}/giveaways`, { channelId: '910000000000000050', prize: 'Discord Nitro', winnerCount: 2, endsAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('ACTIVE');
    const list = await req('GET', `/guilds/${guildId}/giveaways?view=active`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].seed).toBeNull(); // Seed bleibt bis zum Ende geheim
    const id = list.body[0].id;
    await prisma.giveawayEntry.createMany({ data: ['1', '2', '3'].map((n) => ({ giveawayId: id, userId: `91000000000000010${n}` })) });
    expect((await req('GET', `/guilds/${guildId}/giveaways/${id}/verify`)).status).toBe(400);
    await prisma.giveaway.update({ where: { id }, data: { status: 'ENDED' } });
    const proof = await req('GET', `/guilds/${guildId}/giveaways/${id}/verify`);
    expect(proof.body.hashMatches).toBe(true);
    expect(proof.body.order).toHaveLength(3);
    const stats = await req('GET', `/guilds/${guildId}/giveaways/stats`);
    expect(stats.body).toMatchObject({ total: 1, totalEntries: 3, uniqueParticipants: 3 });
    expect((await req('POST', `/guilds/${guildId}/giveaways`, { channelId: '910000000000000050', prize: 'X', endsAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    expect((await req('DELETE', `/guilds/${guildId}/giveaways/${id}`)).status).toBe(200);
  });

  it('RAD-Wahl: Erstellen, Kandidaten, geheime Stimmen (nur Summen sichtbar)', async () => {
    const bad = await req('POST', `/guilds/${guildId}/elections`, { title: 'RAD', channelId: '910000000000000050', nominationHours: 48, votingHours: 48, repeatDays: 2 });
    expect(bad.status).toBe(400);
    const created = await req('POST', `/guilds/${guildId}/elections`, { title: 'RAD-Wahl', channelId: '910000000000000050', seats: 2, votesPerVoter: 2, termDays: 90, repeatDays: 90 });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('NOMINATION');
    expect(created.body.messageId).toBe('910000000000000901');
    const id = created.body.id;
    const added = await req('POST', `/guilds/${guildId}/elections/${id}/candidates`, { userId: '910000000000000201', statement: 'Ich mach das!' });
    expect(added.body.candidates).toHaveLength(1);
    await prisma.election.update({ where: { id }, data: { status: 'VOTING' } });
    await prisma.electionVote.create({ data: { electionId: id, voterHash: 'a'.repeat(64), candidateIds: ['910000000000000201'] } });
    const detail = await req('GET', `/guilds/${guildId}/elections/${id}`);
    expect(detail.body.turnout).toBe(1);
    // Die API gibt keine einzelnen Stimmen heraus
    expect(JSON.stringify(detail.body)).not.toContain('a'.repeat(64));
    expect(detail.body.votes).toBeUndefined();
    expect((await req('DELETE', `/guilds/${guildId}/elections/${id}`)).status).toBe(400);
  });

  it('Beschlüsse und Rollen-Panels', async () => {
    const r = await req('POST', `/guilds/${guildId}/resolutions`, { title: 'Neuer Clip-Kanal', channelId: '910000000000000050', majority: 'two_thirds', quorum: 3, hours: 12 });
    expect(r.status).toBe(201);
    const list = await req('GET', `/guilds/${guildId}/resolutions`);
    expect(list.body[0]).toMatchObject({ title: 'Neuer Clip-Kanal', status: 'OPEN', votesCast: 0, outcome: null });
    const panel = await req('POST', `/guilds/${guildId}/role-panels`, { channelId: '910000000000000050', title: 'Spiele', roles: [{ roleId: '910000000000000070', label: 'Minecraft', emoji: '⛏️' }] });
    expect(panel.status).toBe(201);
    expect(panel.body.messageId).toBe('910000000000000903');
    expect((await req('POST', `/guilds/${guildId}/role-panels`, { channelId: '910000000000000050', title: 'Leer', roles: [] })).status).toBe(400);
    expect((await req('DELETE', `/guilds/${guildId}/role-panels/${panel.body.id}`)).status).toBe(200);
  });

  it('Umfragen, Vorschläge, Reputation und Einladungen', async () => {
    const poll = await req('POST', `/guilds/${guildId}/polls`, { channelId: '910000000000000050', question: 'Pizza oder Burger?', options: [{ label: 'Pizza' }, { label: 'Burger' }], hours: 2 });
    expect(poll.status).toBe(201);
    await prisma.pollVote.createMany({ data: [{ pollId: poll.body.id, userId: '910000000000000301', choices: [0] }, { pollId: poll.body.id, userId: '910000000000000302', choices: [0] }] });
    const polls = await req('GET', `/guilds/${guildId}/polls`);
    expect(polls.body[0].tally).toMatchObject({ counts: [2, 0], voters: 2, percents: [100, 0] });
    await prisma.suggestion.create({ data: { guildId, number: 1, userId: '910000000000000301', content: 'Mehr Emojis', channelId: '910000000000000050', up: 3 } });
    const sugg = await req('GET', `/guilds/${guildId}/suggestions?status=PENDING`);
    expect(sugg.body).toMatchObject({ total: 1, counts: { PENDING: 1 } });
    await prisma.reputationLog.create({ data: { guildId, fromId: '910000000000000301', toId: '910000000000000302' } });
    expect((await req('GET', `/guilds/${guildId}/reputation`)).body.total).toBe(1);
    await prisma.inviteJoin.createMany({ data: [{ guildId, userId: '910000000000000401', inviterId: '910000000000000301' }, { guildId, userId: '910000000000000402', inviterId: '910000000000000301', fake: true }] });
    const inv = await req('GET', `/guilds/${guildId}/invites`);
    expect(inv.body.leaderboard[0]).toMatchObject({ userId: '910000000000000301', total: 2, fake: 1, net: 1 });
  });

  it('Team-Manager, Backups und Feeds', async () => {
    const tooMany = await req('POST', `/guilds/${guildId}/staff/forms`, { name: 'X', questions: Array(6).fill({ label: 'Frage' }) });
    expect(tooMany.status).toBe(400);
    const form = await req('POST', `/guilds/${guildId}/staff/forms`, { name: 'Team', questions: [{ label: 'Warum?' }], panelChannelId: '910000000000000050' });
    expect(form.status).toBe(201);
    expect(form.body.messageId).toBe('910000000000000905');
    const task = await req('POST', `/guilds/${guildId}/staff/tasks`, { title: 'Regeln überarbeiten', assigneeId: '910000000000000301', priority: 'high' });
    expect(task.status).toBe(201);
    const done = await req('PATCH', `/guilds/${guildId}/staff/tasks/${task.body.id}`, { status: 'DONE' });
    expect(done.body.doneAt).toBeTruthy();
    expect((await req('GET', `/guilds/${guildId}/staff/overview`)).body).toMatchObject({ openTasks: 0, pendingApplications: 0 });
    expect((await req('GET', `/guilds/${guildId}/backups`)).body).toEqual([]);
    expect((await req('POST', `/guilds/${guildId}/backups/1/restore`, { structure: true, modules: false, confirm: 'nein' })).status).toBe(400);
    const badFeed = await req('POST', `/guilds/${guildId}/feeds`, { type: 'rss', source: 'ftp://example.com/feed', channelId: '910000000000000050' });
    expect(badFeed.status).toBe(400);
  });

  it('Pings: Giveaway speichert die Auswahl, Ticket-Antwort reicht sie an den Bot weiter', async () => {
    const ping = { roleIds: ['910000000000000070'], userIds: ['910000000000000301'], everyone: 'here' };
    const created = await req('POST', `/guilds/${guildId}/giveaways`, { channelId: '910000000000000050', prize: 'Ping-Test', endsAt: new Date(Date.now() + 3_600_000).toISOString(), ping });
    expect(created.status).toBe(201);
    expect((await prisma.giveaway.findUnique({ where: { id: created.body.id } }))!.ping).toEqual(ping);
    const bad = await req('POST', `/guilds/${guildId}/giveaways`, { channelId: '910000000000000050', prize: 'X', endsAt: new Date(Date.now() + 3_600_000).toISOString(), ping: { everyone: 'alle' } });
    expect(bad.status).toBe(400);
    const lookup = await req('GET', `/guilds/${guildId}/members/lookup?ids=910000000000000301,quatsch`);
    expect(lookup.status).toBe(200);
    expect(lookup.body).toHaveLength(1);
  });

  it('Push: Gerät anmelden, bestätigen, Fehler zählen, abmelden', async () => {
    const info = await req('GET', `/guilds/${guildId}/push`);
    expect(info.status).toBe(200);
    expect(info.body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(info.body.subscription).toBeNull();
    const endpoint = 'https://push.example.invalid/send/e2e-device';
    const sub = await req('POST', `/guilds/${guildId}/push/subscribe`, { subscription: { endpoint, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } }, kinds: ['raid', 'ticket'] });
    expect(sub.status).toBe(201);
    expect((await req('GET', `/guilds/${guildId}/push?endpoint=${encodeURIComponent(endpoint)}`)).body.subscription).toMatchObject({ active: true, kinds: ['raid', 'ticket'] });
    expect((await req('POST', `/guilds/${guildId}/push/refresh`, { endpoint })).body.active).toBe(true);
    // Nur passende Arten werden verschickt; der Testendpunkt ist nicht erreichbar → Fehler wird gezählt
    const { dispatch } = await import('../src/api/push');
    expect(await dispatch(guildId, { kind: 'automod', title: 'x', body: 'y' })).toBe(0);
    await dispatch(guildId, { kind: 'raid', title: 'Raid', body: 'Test' });
    expect((await prisma.pushSubscription.findUnique({ where: { endpoint } }))!.failures).toBe(1);
    // Test-Nachricht liefert eine verständliche Fehlermeldung
    const test = await req('POST', `/guilds/${guildId}/push/test`, { endpoint });
    expect(test.status).toBe(502);
    expect(test.body.error).toMatch(/Push-Dienst/);
    // Kurz hintereinander: zweite Meldung wird gebündelt statt sofort gesendet
    const { clearPushQueue } = await import('../src/api/push');
    await req('POST', `/guilds/${guildId}/push/subscribe`, { subscription: { endpoint, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } } });
    expect((await req('GET', `/guilds/${guildId}/push?endpoint=${encodeURIComponent(endpoint)}`)).body.subscription.kinds.length).toBeGreaterThan(10);
    const before = (await prisma.pushSubscription.findUnique({ where: { endpoint } }))!.failures;
    await dispatch(guildId, { kind: 'log', title: 'a', body: '' });
    await dispatch(guildId, { kind: 'log', title: 'b', body: '' });
    expect((await prisma.pushSubscription.findUnique({ where: { endpoint } }))!.failures).toBe(before + 1);
    clearPushQueue();
    // Verlauf für die Glocke
    const { remember } = await import('../src/api/push');
    await remember(guildId, { kind: 'members', title: 'Neues Mitglied', body: 'Lena' }, Date.now());
    const hist = await req('GET', `/guilds/${guildId}/push/history`);
    expect(hist.body[0]).toMatchObject({ kind: 'members', title: 'Neues Mitglied' });
    await redis().del(`dos:notices:${guildId}`);
    expect((await req('POST', `/guilds/${guildId}/push/subscribe`, { subscription: { endpoint: 'http://unsicher.example/x', keys: { p256dh: 'aaaaaaaaaaaa', auth: 'aaaaaaaaaa' } } })).status).toBe(400);
    expect((await req('POST', `/guilds/${guildId}/push/unsubscribe`, { endpoint })).status).toBe(200);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint } })).toBeNull();
  });

  it('Server-Rückblick aus den Statistiken', async () => {
    await prisma.memberProfile.createMany({ data: [{ guildId, userId: '910000000000000501', username: 'Vielschreiber' }, { guildId, userId: '910000000000000502', username: 'Ruhig' }] });
    // 21:30 UTC = 22:30 in Berlin (Winterzeit) → Nachteulen
    await prisma.guildStatHour.createMany({ data: [{ guildId, hour: new Date('2026-11-10T21:00:00Z'), messages: 80, joins: 3, voiceMinutes: 120 }, { guildId, hour: new Date('2026-11-11T09:00:00Z'), messages: 20 }, { guildId, hour: new Date('2026-10-05T12:00:00Z'), messages: 50 }] });
    await prisma.memberDailyStat.createMany({ data: [{ guildId, userId: '910000000000000501', date: new Date('2026-11-10'), messages: 70, voiceMinutes: 120 }, { guildId, userId: '910000000000000502', date: new Date('2026-11-11'), messages: 30 }] });
    const res = await req('GET', `/guilds/${guildId}/recap?kind=month&year=2026&month=11`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ label: 'November 2026', empty: false, peakHour: 22, totals: { messages: 100, joins: 3, voiceMinutes: 120, activeMembers: 2 }, trend: { messages: 100 } });
    expect(res.body.personality.title).toBe('Nachteulen');
    expect(res.body.topChatters[0]).toMatchObject({ username: 'Vielschreiber', value: 70 });
    expect(res.body.busiestDay).toEqual({ date: '2026-11-10', messages: 80 });
    expect((await req('GET', `/guilds/${guildId}/recap?kind=month&year=2020&month=1`)).body.empty).toBe(true);
  });

  it('Control Center liefert Systemstatus und Warnungen', async () => {
    const res = await req('GET', `/guilds/${guildId}/control`);
    expect(res.status).toBe(200);
    expect(res.body.system.database.ok).toBe(true);
    expect(res.body.system.redis.ok).toBe(true);
    expect(res.body.modules.giveaways).toBe(true);
    expect(Array.isArray(res.body.warnings)).toBe(true);
  });

  it('Dashboard-Berechtigungen und Audit-Log', async () => {
    const perm = await req('POST', `/guilds/${guildId}/settings/permissions`, { targetType: 'ROLE', targetId: '910000000000000060', level: 'MODERATOR' });
    expect(perm.status).toBe(201);
    const everyoneAdmin = await req('POST', `/guilds/${guildId}/settings/permissions`, { targetType: 'ROLE', targetId: guildId, level: 'ADMIN' });
    expect(everyoneAdmin.status).toBe(400);
    await new Promise((r) => setTimeout(r, 200));
    const audit = await req('GET', `/guilds/${guildId}/settings/audit`);
    expect(audit.body.total).toBeGreaterThan(3);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toContain('POST /settings/permissions');
  });

  it('Übersicht und Logs liefern Daten', async () => {
    const ov = await req('GET', `/guilds/${guildId}/overview?days=7`);
    expect(ov.status).toBe(200);
    expect(ov.body.series).toHaveLength(7);
    expect(ov.body.hourly).toHaveLength(24);
    expect((await req('GET', `/guilds/${guildId}/logs`)).body.items).toEqual([]);
  });

  it('WebSocket: Abonnement und Live-Event', async () => {
    const { WebSocket } = await import('ws');
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { Cookie: cookie } });
    const messages: { type: string }[] = [];
    ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'subscribe', guildId }));
    await new Promise((r) => setTimeout(r, 300));
    await fakeBot.publishEvent(guildId, 'member.join', { id: '1', memberCount: 43 });
    await fakeBot.publishEvent('999999999999999999', 'member.join', { id: '2' }); // fremder Server → nicht zustellen
    await new Promise((r) => setTimeout(r, 300));
    ws.close();
    const types = messages.map((m) => m.type);
    expect(types).toContain('subscribed');
    expect(types.filter((t) => t === 'member.join')).toHaveLength(1);

    const anon = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const err = await new Promise<string>((r) => anon.once('unexpected-response', (_req, res) => r(String(res.statusCode))));
    expect(err).toBe('401');
  });
});
