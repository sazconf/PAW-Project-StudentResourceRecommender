const {
  discoverResources,
  scoreResource,
  recommendationReason,
  approvedMetadata,
  tokenize
} = require('../../../services/resourceDiscovery.service');
const { cloneResources } = require('../../fixtures/resources.fixture');

describe('services/resourceDiscovery.service', () => {
  it('tokenizes text and suppresses unapproved AI metadata', () => {
    expect(tokenize('CSS Grid & Flexbox! a')).toEqual(['css', 'grid', 'flexbox']);

    const unapproved = cloneResources().find((r) => r.analysis_status === 'none');
    expect(approvedMetadata(unapproved)).toEqual({ topics: [], prerequisites: [] });

    const approved = cloneResources().find((r) => r.analysis_status === 'approved');
    expect(approvedMetadata(approved).topics.length).toBeGreaterThan(0);
  });

  it('scores and ranks beginner resources ahead of advanced ones for beginner queries', async () => {
    const catalog = cloneResources();
    const { resources } = await discoverResources('I want to learn programming from beginner', {
      interpretQuery: async () => ({
        subject: 'Programming',
        topics: ['Python', 'Loops'],
        keywords: ['python', 'basics'],
        difficulty: 'Beginner',
        learning_goal: 'Learn Python syntax from zero'
      }),
      findResources: async () => catalog
    });

    expect(resources.length).toBeGreaterThan(0);
    expect(resources[0].title).toBe('Python for Absolute Beginners');
    expect(resources[0].recommendationReason).toContain('beginner level');
    expect(resources[0].relevanceScore).toBeGreaterThan(0);
  });

  it('prevents unapproved topics from leaking or influencing discovery results', async () => {
    const catalog = cloneResources();
    const { resources } = await discoverResources('Rust ownership borrow checker', {
      interpretQuery: async () => ({
        subject: 'Programming',
        topics: ['Rust Ownership'],
        keywords: ['rust', 'ownership'],
        difficulty: 'Beginner',
        learning_goal: 'Learn Rust ownership'
      }),
      findResources: async () => catalog
    });

    // Fixture #5 is analysis_status='none' with topics=['Rust Ownership'] — must not match!
    expect(resources).toEqual([]);
  });

  it('nullifies unapproved difficulty_reason and analysis_confidence on returned resources', async () => {
    const catalog = cloneResources();
    catalog[4].difficulty_reason = 'Hidden unapproved reason';
    catalog[4].analysis_confidence = 0.44;

    const { resources } = await discoverResources('CSS Grid layout', {
      interpretQuery: async () => ({
        subject: 'Web Development',
        topics: [],
        keywords: ['css', 'grid'],
        difficulty: 'Beginner',
        learning_goal: 'Learn CSS grid'
      }),
      findResources: async () => catalog
    });

    expect(resources).toHaveLength(1);
    expect(resources[0].title).toBe('Unassessed CSS Grid Reference');
    expect(resources[0].difficulty_reason).toBeNull();
    expect(resources[0].analysis_confidence).toBeNull();
    expect(
      recommendationReason(
        resources[0],
        scoreResource(resources[0], {
          subject: 'Web Development',
          topics: [],
          keywords: ['css', 'grid'],
          difficulty: 'Beginner',
          learning_goal: 'Learn CSS grid'
        }),
        { difficulty: 'Beginner' }
      )
    ).toContain('Matches your');
  });
});
