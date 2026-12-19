const bcrypt = require('bcryptjs');

// Configure isolated, non-production environment defaults BEFORE loading app modules.
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'test-mock-gemini-api-key';
process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
process.env.SESSION_SECRET = 'ssr-week11-test-session-secret';
process.env.ADMIN_USERNAME = 'admin';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_CHAT_ID = '';

const TEST_ADMIN_USERNAME = 'admin';
const TEST_ADMIN_PASSWORD = 'AdminPass123!';
process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync(TEST_ADMIN_PASSWORD, 4);

globalThis.__ssrTestAuth = {
  username: TEST_ADMIN_USERNAME,
  password: TEST_ADMIN_PASSWORD,
  passwordHash: process.env.ADMIN_PASSWORD_HASH
};

// Mock @google/genai globally in CommonJS require cache so NO test ever makes live Gemini API calls.
const geminiMock = {
  calls: [],
  handler: async () => ({ text: 'Mock Gemini response.' }),
  setReply(text) {
    this.handler = async () => ({ text });
  },
  setImpl(fn) {
    this.handler = fn;
  },
  reset() {
    this.calls = [];
    this.handler = async () => ({ text: 'Mock Gemini response.' });
  }
};
globalThis.__geminiMock = geminiMock;

const genaiResolvedPath = require.resolve('@google/genai');
class MockGoogleGenAI {
  constructor(options = {}) {
    this.apiKey = options.apiKey;
    this.models = {
      generateContent: async (requestConfig) => {
        geminiMock.calls.push({ apiKey: this.apiKey, requestConfig });
        return geminiMock.handler(requestConfig);
      }
    };
  }
}

require.cache[genaiResolvedPath] = {
  id: genaiResolvedPath,
  filename: genaiResolvedPath,
  loaded: true,
  exports: { GoogleGenAI: MockGoogleGenAI }
};

// Mock node-telegram-bot-api (v2) globally in CommonJS require cache so NO test ever makes live Telegram API calls.
const telegramMock = {
  botInstances: [],
  apiInstances: [],
  sendMessageCalls: [],
  pollingStartedCount: 0,
  stopCalls: 0,
  closeCalls: 0,
  commands: new Map(),
  catchHandlers: [],
  sendMessageImpl: async (params) => ({
    message_id: 1001,
    chat: { id: params.chat_id },
    text: params.text
  }),
  startPollingImpl: async () => undefined,
  setSendMessageImpl(fn) {
    this.sendMessageImpl = fn;
  },
  reset() {
    this.botInstances = [];
    this.apiInstances = [];
    this.sendMessageCalls = [];
    this.pollingStartedCount = 0;
    this.stopCalls = 0;
    this.closeCalls = 0;
    this.commands = new Map();
    this.catchHandlers = [];
    this.sendMessageImpl = async (params) => ({
      message_id: 1001,
      chat: { id: params.chat_id },
      text: params.text
    });
    this.startPollingImpl = async () => undefined;
  }
};
globalThis.__telegramMock = telegramMock;

const telegramResolvedPath = require.resolve('node-telegram-bot-api');
class MockTelegramApi {
  constructor(token, options = {}) {
    this.token = token;
    this.options = options;
    telegramMock.apiInstances.push(this);
  }

  async sendMessage(params) {
    telegramMock.sendMessageCalls.push(params);
    return telegramMock.sendMessageImpl(params);
  }
}

class MockTelegramBot {
  constructor(token, options = {}) {
    this.token = token;
    this.options = options;
    this.api = new MockTelegramApi(token, options);
    this._running = false;
    telegramMock.botInstances.push(this);
  }

  command(name, handler) {
    telegramMock.commands.set(name, handler);
    return this;
  }

  catch(handler) {
    telegramMock.catchHandlers.push(handler);
    return this;
  }

  async startPolling() {
    this._running = true;
    telegramMock.pollingStartedCount += 1;
    return telegramMock.startPollingImpl();
  }

  stop() {
    this._running = false;
    telegramMock.stopCalls += 1;
  }

  async close() {
    telegramMock.closeCalls += 1;
  }

  isRunning() {
    return this._running;
  }
}

require.cache[telegramResolvedPath] = {
  id: telegramResolvedPath,
  filename: telegramResolvedPath,
  loaded: true,
  exports: { Bot: MockTelegramBot, Api: MockTelegramApi }
};

// Database safety guard: prevent any unmocked PostgreSQL query from reaching the dev database.
const db = require('../../config/db');

beforeEach(() => {
  geminiMock.reset();
  telegramMock.reset();
  process.env.TELEGRAM_BOT_TOKEN = '';
  process.env.TELEGRAM_CHAT_ID = '';

  vi.spyOn(db.pool, 'query').mockImplementation(async (sql) => {
    throw new Error(`Blocked unmocked PostgreSQL pool.query in test: ${String(sql).slice(0, 80)}`);
  });
  vi.spyOn(db.pool, 'connect').mockImplementation(async () => {
    throw new Error('Blocked unmocked PostgreSQL pool.connect in test.');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
