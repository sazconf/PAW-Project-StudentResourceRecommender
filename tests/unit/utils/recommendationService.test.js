const { getRecommendations, getSampleResources } = require('../../../utils/recommendationService');
const { cloneResources } = require('../../fixtures/resources.fixture');

describe('utils/recommendationService', () => {
  it('returns defensive copies of sample resources', () => {
    const first = getSampleResources();
    const second = getSampleResources();
    expect(first.length).toBe(5);
    first[0].title = 'Mutated';
    expect(second[0].title).not.toBe('Mutated');
  });

  it('ranks resources matching recent search history with recency weighting', () => {
    const pool = cloneResources();
    const recommendations = getRecommendations(
      [
        { keyword: 'javascript async arrays', subject: 'Programming', difficulty: 'Intermediate' },
        { keyword: 'algebra equations', subject: 'Mathematics', difficulty: 'Beginner' }
      ],
      pool
    );

    expect(recommendations.length).toBe(3);
    expect(recommendations[0].title).toBe('JavaScript Problem Solving');
    expect(recommendations[0].relevanceScore).toBeGreaterThan(50);
    expect(recommendations[0].relevanceScore).toBeLessThanOrEqual(99);
    expect(Array.isArray(recommendations[0].keywords)).toBe(true);
  });

  it('falls back to beginner-first ordering when history is empty or has no matches', () => {
    const pool = cloneResources();
    const emptyRecs = getRecommendations([], pool);
    expect(emptyRecs.length).toBe(3);
    expect(emptyRecs[0].difficulty).toBe('Beginner');
    expect(emptyRecs[0].relevanceScore).toBeUndefined();

    const unmatchedRecs = getRecommendations([{ keyword: 'quantum astrophotography' }], pool);
    expect(unmatchedRecs[0].difficulty).toBe('Beginner');
  });

  it('caps processed search history at 20 entries and handles malformed inputs safely', () => {
    const pool = cloneResources();
    const oversizedHistory = Array.from({ length: 25 }, (_, i) => ({
      keyword: i >= 20 ? 'sharding replication consensus' : 'unrelatedtoken',
      subject: i >= 20 ? 'Computer Science' : '',
      difficulty: 'InvalidDifficulty'
    }));

    const recs = getRecommendations(oversizedHistory, pool);
    // Items at index >= 20 must be ignored by normalizeHistory().slice(0, 20)
    expect(recs[0].difficulty).toBe('Beginner');
  });
});
