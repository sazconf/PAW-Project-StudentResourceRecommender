const bcrypt = require('bcryptjs');

// Configure isolated, non-production environment defaults BEFORE loading app modules.
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'test-mock-gemini-api-key';
process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
process.env.SESSION_SECRET = 'ssr-week11-test-session-secret';
process.env.ADMIN_USERNAME = 'admin';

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

// Database safety guard: prevent any unmocked PostgreSQL query from reaching the dev database.
const db = require('../../config/db');

beforeEach(() => {
  geminiMock.reset();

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
