const {
  interpretLearningQuery,
  QueryUnderstandingError,
  validateQuery,
  validateIntent,
  fallbackIntent,
  MAX_QUERY_LENGTH
} = require('../../../services/queryUnderstanding.service');

describe('services/queryUnderstanding.service', () => {
  it('validates empty, non-string, and >500 character queries cleanly', () => {
    expect(validateQuery('  learn python basics  ')).toBe('learn python basics');
    expect(validateQuery('a'.repeat(MAX_QUERY_LENGTH))).toHaveLength(MAX_QUERY_LENGTH);

    for (const bad of ['', '   ', null, 123, 'b'.repeat(MAX_QUERY_LENGTH + 1)]) {
      expect(() => validateQuery(bad)).toThrow(QueryUnderstandingError);
    }
  });

  it('validates structured intent objects and rejects missing or malformed fields', () => {
    const valid = validateIntent({
      subject: 'Programming',
      topics: ['Python', 'Functions'],
      keywords: ['python', 'loops'],
      difficulty: 'Beginner',
      learning_goal: 'Learn Python fundamentals'
    });
    expect(valid.difficulty).toBe('Beginner');

    const invalidPayloads = [
      null,
      [],
      { subject: 'Programming' },
      {
        subject: '',
        topics: ['Python'],
        keywords: ['python'],
        difficulty: 'Beginner',
        learning_goal: 'Learn Python'
      },
      {
        subject: null,
        topics: ['Python'],
        keywords: ['python'],
        difficulty: 'Expert',
        learning_goal: 'Learn Python'
      },
      {
        subject: null,
        topics: [''],
        keywords: ['python'],
        difficulty: 'Beginner',
        learning_goal: 'Learn Python'
      },
      {
        subject: null,
        topics: ['Python'],
        keywords: ['python'],
        difficulty: 'Beginner',
        learning_goal: ''
      }
    ];

    for (const payload of invalidPayloads) {
      expect(() => validateIntent(payload)).toThrow(QueryUnderstandingError);
    }
  });

  it('parses valid plain and fenced JSON responses from Gemini', async () => {
    const intent = await interpretLearningQuery('Learn PostgreSQL normalization', {
      generateGeminiResponse: vi.fn().mockResolvedValue(
        '```json\n{"subject":"Computer Science","topics":["PostgreSQL"],"keywords":["sql","normalization"],"difficulty":"Intermediate","learning_goal":"Master SQL schemas"}\n```'
      )
    });

    expect(intent.source).toBe('gemini');
    expect(intent.subject).toBe('Computer Science');
    expect(intent.topics).toEqual(['PostgreSQL']);
    expect(intent.difficulty).toBe('Intermediate');
  });

  it('falls back deterministically on malformed JSON or Gemini failures while preserving VALIDATION_ERROR', async () => {
    const badJsonResult = await interpretLearningQuery('Learn beginner Python from zero', {
      generateGeminiResponse: vi.fn().mockResolvedValue('not json')
    });
    expect(badJsonResult.source).toBe('fallback');
    expect(badJsonResult.difficulty).toBe('Beginner');
    expect(badJsonResult.keywords).toContain('python');

    const errorResult = await interpretLearningQuery('Advanced distributed algorithms deep dive', {
      generateGeminiResponse: vi.fn().mockRejectedValue(new Error('API down'))
    });
    expect(errorResult.source).toBe('fallback');
    expect(errorResult.difficulty).toBe('Advanced');

    await expect(
      interpretLearningQuery('   ', { generateGeminiResponse: vi.fn() })
    ).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
  });

  it('builds deterministic fallbackIntent filtering stop words', () => {
    const fb = fallbackIntent('How can I learn JavaScript arrays?');
    expect(fb.keywords).toEqual(['javascript', 'arrays']);
    expect(fb.difficulty).toBe('Unknown');
  });
});
