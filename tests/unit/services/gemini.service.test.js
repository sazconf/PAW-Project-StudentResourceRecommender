const geminiConfig = require('../../../config/gemini');
const { generateGeminiResponse, DEFAULT_TIMEOUT_MS } = require('../../../services/gemini.service');

describe('config/gemini & services/gemini.service', () => {
  const savedApiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    process.env.GEMINI_API_KEY = savedApiKey;
  });

  it('throws CONFIGURATION_ERROR when GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;
    delete require.cache[require.resolve('../../../config/gemini')];
    delete require.cache[require.resolve('../../../services/gemini.service')];
    const freshService = require('../../../services/gemini.service');

    await expect(freshService.generateGeminiResponse({ message: 'hello' })).rejects.toMatchObject({
      type: 'CONFIGURATION_ERROR'
    });
  });

  it('validates message input before calling Gemini', async () => {
    for (const badMsg of ['', '   ', null, undefined, 42]) {
      await expect(generateGeminiResponse({ message: badMsg })).rejects.toThrow(
        'Message is required'
      );
    }
  });

  it('keeps systemInstruction separate, slices history to last 10 turns, and forwards temperature', async () => {
    globalThis.__geminiMock.setReply('  Grounded response  ');
    const longHistory = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: `Turn ${i + 1}`
    }));

    const reply = await generateGeminiResponse({
      message: 'Recommend SQL',
      systemInstruction: 'SSR_SYSTEM',
      context: 'DB_CONTEXT',
      history: longHistory,
      temperature: 0.2
    });

    expect(reply).toBe('Grounded response');
    expect(globalThis.__geminiMock.calls).toHaveLength(1);
    const { requestConfig } = globalThis.__geminiMock.calls[0];
    expect(requestConfig.config.systemInstruction).toBe('SSR_SYSTEM');
    expect(requestConfig.config.temperature).toBe(0.2);
    // 10 history turns + 1 current user turn = 11 entries
    expect(requestConfig.contents).toHaveLength(11);
    expect(requestConfig.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Turn 3' }] });
    expect(requestConfig.contents[1]).toEqual({ role: 'model', parts: [{ text: 'Turn 4' }] });
    expect(requestConfig.contents[10].parts[0].text).toBe('DB_CONTEXT\n\nRecommend SQL');
  });

  it('falls back to default temperature when supplied temperature is out of range', async () => {
    globalThis.__geminiMock.setReply('Ok');
    await generateGeminiResponse({ message: 'Test', temperature: 5 });
    expect(globalThis.__geminiMock.calls[0].requestConfig.config.temperature).toBe(0.7);
    expect(geminiConfig.GEMINI_MODEL.length).toBeGreaterThan(0);
    expect(DEFAULT_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('throws EMPTY_RESPONSE when Gemini returns blank text', async () => {
    globalThis.__geminiMock.setReply('   ');
    await expect(generateGeminiResponse({ message: 'Find SQL' })).rejects.toMatchObject({
      type: 'EMPTY_RESPONSE'
    });
  });

  it('throws TIMEOUT_ERROR (504) when the Gemini request exceeds timeoutMs', async () => {
    globalThis.__geminiMock.setImpl(() => new Promise(() => {}));
    await expect(
      generateGeminiResponse({ message: 'Slow call', timeoutMs: 25 })
    ).rejects.toMatchObject({
      type: 'TIMEOUT_ERROR',
      status: 504
    });
  });

  it('classifies authentication, rate-limit (with Retry-After), network, model, and generic errors', async () => {
    const cases = [
      { err: Object.assign(new Error('Invalid API key'), { status: 401 }), type: 'AUTHENTICATION_ERROR', status: 401 },
      {
        err: Object.assign(new Error('Too many requests'), {
          status: 429,
          headers: { 'retry-after': '12' }
        }),
        type: 'RATE_LIMIT_ERROR',
        status: 429,
        retryAfterMs: 12000
      },
      { err: Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' }), type: 'NETWORK_ERROR', status: 503 },
      { err: Object.assign(new Error('Model not found'), { status: 404 }), type: 'MODEL_ERROR', status: 404 },
      { err: new Error('Internal unknown failure'), type: 'API_ERROR', status: 500 }
    ];

    for (const c of cases) {
      globalThis.__geminiMock.setImpl(async () => {
        throw c.err;
      });
      await expect(generateGeminiResponse({ message: 'Test' })).rejects.toMatchObject({
        type: c.type,
        status: c.status,
        ...(c.retryAfterMs !== undefined ? { retryAfterMs: c.retryAfterMs } : {})
      });
    }
  });
});
