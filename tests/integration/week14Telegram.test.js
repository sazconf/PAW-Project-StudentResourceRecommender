const db = require('../../config/db');
const app = require('../../app');
const { isAdminChat } = require('../../config/telegram');
const {
  getBotInstance,
  resetBotInstance,
  sanitizeTelegramError
} = require('../../services/telegram.service');
const { startTelegramBot, stopTelegramBot } = require('../../bot/bot');
const { handleStart } = require('../../bot/handlers/start.handler');
const { handleStats, UNAUTHORIZED_MESSAGE: STATS_DENIED } = require('../../bot/handlers/stats.handler');
const { handleRecent, UNAUTHORIZED_MESSAGE: RECENT_DENIED } = require('../../bot/handlers/recent.handler');
const { loginAsAdmin } = require('../setup/helpers');
const { VALID_NEW_RESOURCE } = require('../fixtures/resources.fixture');

const TEST_TOKEN = '123456789:TEST_FAKE_TELEGRAM_TOKEN_VALUE';
const TEST_ADMIN_CHAT_ID = '987654321';
const UNAUTHORIZED_CHAT_ID = '111222333';

function createMockContext(chatId) {
  const replies = [];
  return {
    chatId,
    chat: { id: chatId },
    message: { chat: { id: chatId } },
    replies,
    async reply(params) {
      replies.push(params);
      return { message_id: 2001, chat: { id: chatId }, ...params };
    }
  };
}

describe('Week 14 Integration: Telegram Bot & Resource Notifications', () => {
  afterEach(async () => {
    await stopTelegramBot();
    resetBotInstance();
  });

  it('does not start Telegram polling when app.js is imported by tests', () => {
    expect(getBotInstance()).toBeNull();
    expect(globalThis.__telegramMock.botInstances).toHaveLength(0);
    expect(globalThis.__telegramMock.pollingStartedCount).toBe(0);
    expect(startTelegramBot()).toBeNull();
    expect(globalThis.__telegramMock.pollingStartedCount).toBe(0);
  });

  it('starts Long Polling exactly once with registered commands and skips cleanly when token is unset', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(startTelegramBot({ allowInTest: true })).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith('Telegram bot disabled: TELEGRAM_BOT_TOKEN is not set.');
    expect(globalThis.__telegramMock.pollingStartedCount).toBe(0);

    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;

    const first = startTelegramBot({ allowInTest: true });
    const second = startTelegramBot({ allowInTest: true });
    await Promise.resolve();

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(globalThis.__telegramMock.botInstances).toHaveLength(1);
    expect(globalThis.__telegramMock.pollingStartedCount).toBe(1);
    expect(Array.from(globalThis.__telegramMock.commands.keys())).toEqual([
      'start',
      'stats',
      'recent'
    ]);

    await stopTelegramBot();
    expect(globalThis.__telegramMock.stopCalls).toBe(1);
    expect(getBotInstance()).toBeNull();
  });

  it('authorizes admin chat ID strictly and fails closed when TELEGRAM_CHAT_ID is unset', () => {
    expect(isAdminChat(TEST_ADMIN_CHAT_ID)).toBe(false);

    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;
    expect(isAdminChat(TEST_ADMIN_CHAT_ID)).toBe(true);
    expect(isAdminChat(Number(TEST_ADMIN_CHAT_ID))).toBe(true);
    expect(isAdminChat(UNAUTHORIZED_CHAT_ID)).toBe(false);
    expect(isAdminChat('')).toBe(false);
    expect(isAdminChat(null)).toBe(false);
    expect(isAdminChat(undefined)).toBe(false);
  });

  it('/start shows available commands and instructions without exposing secrets', async () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;

    const ctx = createMockContext(UNAUTHORIZED_CHAT_ID);
    await handleStart(ctx);

    expect(ctx.replies).toHaveLength(1);
    const text = ctx.replies[0].text;
    expect(text).toContain('/start');
    expect(text).toContain('/stats');
    expect(text).toContain('/recent');
    expect(text).not.toContain(TEST_TOKEN);
    expect(text).not.toContain(TEST_ADMIN_CHAT_ID);
  });

  it('/stats returns real ResourceModel.getStats() counts for admin and rejects unauthorized users without DB access', async () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;

    const querySpy = vi.spyOn(db.pool, 'query');

    // Unauthorized chat -> rejected without querying DB
    const nonAdminCtx = createMockContext(UNAUTHORIZED_CHAT_ID);
    await handleStats(nonAdminCtx);
    expect(nonAdminCtx.replies[0].text).toBe(STATS_DENIED);
    expect(querySpy).not.toHaveBeenCalled();

    // Admin chat -> calls ResourceModel.getStats()
    querySpy.mockResolvedValueOnce({
      rows: [{ total: 608, assessed: 420, unassessed: 188 }]
    });
    const adminCtx = createMockContext(TEST_ADMIN_CHAT_ID);
    await handleStats(adminCtx);

    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(adminCtx.replies[0].text).toContain('Total resources: 608');
    expect(adminCtx.replies[0].text).toContain('Assessed (approved): 420');
    expect(adminCtx.replies[0].text).toContain('Unassessed: 188');

    // Unset TELEGRAM_CHAT_ID -> fails closed without querying DB
    process.env.TELEGRAM_CHAT_ID = '';
    const unsetCtx = createMockContext(TEST_ADMIN_CHAT_ID);
    await handleStats(unsetCtx);
    expect(unsetCtx.replies[0].text).toBe(STATS_DENIED);
    expect(querySpy).toHaveBeenCalledTimes(1);
  });

  it('/recent returns latest resources for admin, handles empty catalogue, and rejects unauthorized users', async () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;

    const querySpy = vi.spyOn(db.pool, 'query');

    // Unauthorized chat -> rejected without querying DB
    const nonAdminCtx = createMockContext(UNAUTHORIZED_CHAT_ID);
    await handleRecent(nonAdminCtx);
    expect(nonAdminCtx.replies[0].text).toBe(RECENT_DENIED);
    expect(querySpy).not.toHaveBeenCalled();

    // Admin chat with resources (ResourceModel.findPage issues COUNT then SELECT)
    querySpy
      .mockResolvedValueOnce({ rows: [{ total: '2' }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 205,
            title: 'Modern PostgreSQL Guide',
            subject: 'Database systems',
            difficulty: 'Intermediate',
            resource_type: 'Documentation',
            url: 'https://www.postgresql.org/docs/'
          },
          {
            id: 204,
            title: 'Intro to Node.js',
            subject: 'Web development',
            difficulty: 'Beginner',
            resource_type: 'Course',
            url: 'https://nodejs.org/en/learn'
          }
        ]
      });

    const adminCtx = createMockContext(TEST_ADMIN_CHAT_ID);
    await handleRecent(adminCtx);

    expect(querySpy).toHaveBeenCalledTimes(2);
    expect(querySpy.mock.calls[1][0]).toContain('ORDER BY created_at DESC, id DESC');
    expect(querySpy.mock.calls[1][1]).toEqual([5, 0]);
    const text = adminCtx.replies[0].text;
    expect(text).toContain('Recent SSR Resources (latest 2):');
    expect(text).toContain('[ID 205] Modern PostgreSQL Guide');
    expect(text).toContain('[ID 204] Intro to Node.js');
    expect(text).toContain('https://www.postgresql.org/docs/');
    expect(adminCtx.replies[0].link_preview_options).toEqual({ is_disabled: true });

    // Empty catalogue
    querySpy
      .mockResolvedValueOnce({ rows: [{ total: '0' }] })
      .mockResolvedValueOnce({ rows: [] });
    const emptyCtx = createMockContext(TEST_ADMIN_CHAT_ID);
    await handleRecent(emptyCtx);
    expect(emptyCtx.replies[0].text).toBe('No learning resources are available in the catalogue yet.');
  });

  it('sends a formatted Telegram notification when admin creates a resource via POST /api/resources', async () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;

    const { agent, csrfToken } = await loginAsAdmin(app);
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({
      rows: [{ id: 301, ...VALID_NEW_RESOURCE, analysis_status: 'none' }]
    });

    const res = await agent
      .post('/api/resources')
      .set('x-csrf-token', csrfToken)
      .send(VALID_NEW_RESOURCE);

    expect(res.status).toBe(201);
    expect(res.body.data.id).toBe(301);
    expect(globalThis.__telegramMock.sendMessageCalls).toHaveLength(1);

    const sent = globalThis.__telegramMock.sendMessageCalls[0];
    expect(sent.chat_id).toBe(TEST_ADMIN_CHAT_ID);
    expect(sent.text).toContain('ID: 301');
    expect(sent.text).toContain(`Title: ${VALID_NEW_RESOURCE.title}`);
    expect(sent.text).toContain(`Subject: ${VALID_NEW_RESOURCE.subject}`);
    expect(sent.text).toContain(`Difficulty: ${VALID_NEW_RESOURCE.difficulty}`);
    expect(sent.text).toContain(`Type: ${VALID_NEW_RESOURCE.resource_type}`);
    expect(sent.text).toContain(`URL: ${VALID_NEW_RESOURCE.url}`);
  });

  it('still returns HTTP 201 when Telegram sendMessage fails and redacts the bot token in logs', async () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
    process.env.TELEGRAM_CHAT_ID = TEST_ADMIN_CHAT_ID;

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.__telegramMock.setSendMessageImpl(async () => {
      throw new Error(`POST https://api.telegram.org/bot${TEST_TOKEN}/sendMessage failed: 502`);
    });

    const { agent, csrfToken } = await loginAsAdmin(app);
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({
      rows: [{ id: 302, ...VALID_NEW_RESOURCE, analysis_status: 'none' }]
    });

    const res = await agent
      .post('/api/resources')
      .set('x-csrf-token', csrfToken)
      .send(VALID_NEW_RESOURCE);

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('success');
    expect(res.body.data.id).toBe(302);
    expect(errorSpy).toHaveBeenCalled();

    const loggedText = errorSpy.mock.calls.flat().join(' ');
    expect(loggedText).not.toContain(TEST_TOKEN);
    expect(loggedText).toContain('[REDACTED_TOKEN]');
    expect(sanitizeTelegramError(new Error(`leak ${TEST_TOKEN}`))).not.toContain(TEST_TOKEN);
  });

  it('skips Telegram notifications cleanly when TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset', async () => {
    const { agent, csrfToken } = await loginAsAdmin(app);
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({
      rows: [{ id: 303, ...VALID_NEW_RESOURCE, analysis_status: 'none' }]
    });

    const res = await agent
      .post('/api/resources')
      .set('x-csrf-token', csrfToken)
      .send(VALID_NEW_RESOURCE);

    expect(res.status).toBe(201);
    expect(globalThis.__telegramMock.sendMessageCalls).toHaveLength(0);
    expect(globalThis.__telegramMock.apiInstances).toHaveLength(0);
  });
});
