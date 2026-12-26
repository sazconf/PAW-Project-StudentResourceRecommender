/**
 * Stage 4 resource discovery tests.
 *
 * Run with: node tests/legacy/resourceDiscovery.test.js
 */

const {
  interpretLearningQuery,
  QueryUnderstandingError
} = require('../../services/queryUnderstanding.service');
const { discoverResources } = require('../../services/resourceDiscovery.service');

const validIntent = {
  subject: 'Computer Networking',
  topics: ['networking fundamentals', 'protocols', 'IP addressing'],
  keywords: ['networking', 'protocols', 'IP'],
  difficulty: 'Beginner',
  learning_goal: 'Build foundational networking knowledge'
};

const resources = [
  {
    id: 1,
    title: 'Networking Fundamentals',
    subject: 'Computer Networking',
    keyword: 'networking, protocols, TCP/IP',
    description: 'A beginner introduction to network protocols and IP addressing.',
    difficulty: 'Beginner',
    resource_type: 'Tutorial',
    url: 'https://example.com/networking',
    analysis_status: 'approved',
    topics: ['networking fundamentals', 'protocols'],
    prerequisites: []
  },
  {
    id: 2,
    title: 'Advanced Routing',
    subject: 'Computer Networking',
    keyword: 'routing, BGP',
    description: 'Advanced routing design and enterprise network architecture.',
    difficulty: 'Advanced',
    resource_type: 'Documentation',
    url: 'https://example.com/routing',
    analysis_status: 'approved',
    topics: ['routing'],
    prerequisites: ['Networking fundamentals']
  },
  {
    id: 3,
    title: 'Networking Suggestion',
    subject: 'Computer Networking',
    keyword: 'networking',
    description: 'This row contains unapproved suggested enrichment.',
    difficulty: 'Beginner',
    resource_type: 'Article',
    url: 'https://example.com/suggestion',
    analysis_status: 'suggested',
    topics: ['secret topic'],
    prerequisites: ['secret prerequisite']
  },
  {
    id: 4,
    title: 'Algebra Foundations',
    subject: 'Mathematics',
    keyword: 'algebra, equations',
    description: 'Foundational equations and variables.',
    difficulty: 'Beginner',
    resource_type: 'Course',
    url: 'https://example.com/algebra',
    analysis_status: 'none',
    topics: null,
    prerequisites: null
  }
];

let passCount = 0;
let failCount = 0;

function assertTest(condition, name) {
  if (condition) {
    console.log(`  ✓ PASS: ${name}`);
    passCount++;
  } else {
    console.error(`  ✗ FAIL: ${name}`);
    failCount++;
  }
}

async function runTests() {
  console.log('=== Stage 4 Resource Discovery Tests ===\n');

  console.log('[1] Query interpretation');
  const interpreted = await interpretLearningQuery('I want to learn networking from zero.', {
    generateGeminiResponse: async () =>
      JSON.stringify({
        ...validIntent,
        difficulty: 'Beginner'
      })
  });
  assertTest(interpreted.source === 'gemini', 'Uses Gemini interpretation when valid');
  assertTest(interpreted.difficulty === 'Beginner', 'Preserves interpreted difficulty');
  assertTest(interpreted.topics.includes('protocols'), 'Returns interpreted topics');

  console.log('\n[2] Malformed and failed Gemini responses');
  const malformed = await interpretLearningQuery('Learn networking', {
    generateGeminiResponse: async () => 'not json'
  });
  assertTest(malformed.source === 'fallback', 'Malformed Gemini output uses fallback');
  assertTest(Array.isArray(malformed.keywords), 'Fallback returns searchable keywords');
  const failed = await interpretLearningQuery('Learn networking from zero', {
    generateGeminiResponse: async () => {
      throw new Error('Gemini unavailable');
    }
  });
  assertTest(failed.difficulty === 'Beginner', 'Gemini failure detects beginner intent');
  let invalidQueryRejected = false;
  try {
    await interpretLearningQuery('   ');
  } catch (error) {
    invalidQueryRejected = error instanceof QueryUnderstandingError;
  }
  assertTest(invalidQueryRejected, 'Empty query is rejected safely');

  console.log('\n[3] PostgreSQL-grounded ranking and filtering');
  const discovery = await discoverResources('networking from zero', {
    interpretQuery: async () => validIntent,
    findResources: async () => resources
  });
  assertTest(discovery.resources.length === 4, 'Returns matching resources, including manual records');
  assertTest(discovery.resources[0].id === 1, 'Beginner networking resource ranks first');
  assertTest(
    discovery.resources.some((resource) => resource.id === 2),
    'Advanced resource remains available but is not first for beginners'
  );
  const advancedDiscovery = await discoverResources('advanced routing', {
    interpretQuery: async () => ({
      subject: 'Computer Networking',
      topics: ['routing'],
      keywords: ['routing', 'BGP'],
      difficulty: 'Advanced',
      learning_goal: 'Master advanced routing'
    }),
    findResources: async () => resources
  });
  assertTest(advancedDiscovery.resources[0].id === 2, 'Advanced query ranks advanced resources first');
  assertTest(
    discovery.resources.every((resource) => resources.some((source) => source.id === resource.id)),
    'Every result comes from the PostgreSQL resource set'
  );
  const suggested = discovery.resources.find((resource) => resource.id === 3);
  assertTest(suggested.topics.length === 0, 'Unapproved topics do not influence or leak into results');
  assertTest(Boolean(discovery.resources[0].recommendationReason), 'Results include deterministic explanations');
  assertTest(
    typeof discovery.resources[0].relevanceScore === 'number' &&
      discovery.resources[0].relevanceScore > 0,
    'Relevance score reflects matching fields'
  );

  const empty = await discoverResources('quantum astrophysics', {
    interpretQuery: async () => ({
      subject: 'Quantum Astrophysics',
      topics: ['quantum astrophysics'],
      keywords: ['quantum', 'astrophysics'],
      difficulty: 'Unknown',
      learning_goal: 'Learn quantum astrophysics'
    }),
    findResources: async () => resources
  });
  assertTest(empty.resources.length === 0, 'Unmatched queries return an honest empty result');

  console.log('\n[4] No hallucinated resources');
  assertTest(
    discovery.resources.every((resource) => [1, 2, 3, 4].includes(resource.id)),
    'No resource outside the retrieved set is returned'
  );

  console.log('\n========================================');
  console.log(` Resource Discovery Tests: ${passCount} passed, ${failCount} failed`);
  console.log('========================================');
  if (failCount > 0) process.exitCode = 1;
}

runTests().catch((error) => {
  console.error('Test runner error:', error);
  process.exitCode = 1;
});
