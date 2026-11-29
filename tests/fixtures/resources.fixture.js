const SAMPLE_RESOURCES = [
  {
    id: 1,
    title: 'Algebra Foundations Lab',
    subject: 'Mathematics',
    keyword: 'algebra, equations, expressions, variables',
    difficulty: 'Beginner',
    resource_type: 'Video Tutorial',
    description: 'A guided practice set for equations, expressions, and variables.',
    url: 'https://example.edu/ssr/algebra-foundations',
    topics: ['Linear Equations', 'Polynomials'],
    prerequisites: [],
    difficulty_reason: 'Starts from foundational algebraic expressions.',
    analysis_confidence: 0.92,
    analysis_status: 'approved',
    analysis_description: 'A guided practice set for equations, expressions, and variables.',
    analysis_subject: 'Mathematics',
    analysis_keyword: 'algebra, equations, variables',
    analysis_difficulty: 'Beginner',
    analysis_resource_type: 'Video',
    analysis_timestamp: '2026-11-10T10:00:00.000Z',
    assessment_version: 1,
    created_at: '2026-11-01T08:00:00.000Z'
  },
  {
    id: 2,
    title: 'Python for Absolute Beginners',
    subject: 'Programming',
    keyword: 'python, variables, loops, functions, basics',
    difficulty: 'Beginner',
    resource_type: 'Course',
    description: 'Step-by-step introduction to Python syntax, control flow, and functions.',
    url: 'https://example.edu/ssr/python-beginners',
    topics: ['Python Basics', 'Control Flow', 'Functions'],
    prerequisites: [],
    difficulty_reason: 'Designed for learners with zero prior coding experience.',
    analysis_confidence: 0.95,
    analysis_status: 'approved',
    analysis_description: 'Step-by-step introduction to Python syntax, control flow, and functions.',
    analysis_subject: 'Programming',
    analysis_keyword: 'python, loops, functions',
    analysis_difficulty: 'Beginner',
    analysis_resource_type: 'Course',
    analysis_timestamp: '2026-11-10T10:05:00.000Z',
    assessment_version: 1,
    created_at: '2026-11-02T08:00:00.000Z'
  },
  {
    id: 3,
    title: 'JavaScript Problem Solving',
    subject: 'Programming',
    keyword: 'javascript, arrays, functions, debugging, async',
    difficulty: 'Intermediate',
    resource_type: 'Interactive Lab',
    description: 'Build confidence with JavaScript arrays, closures, and async debugging.',
    url: 'https://example.edu/ssr/js-problem-solving',
    topics: ['JavaScript', 'Arrays', 'Debugging'],
    prerequisites: ['Basic programming syntax'],
    difficulty_reason: 'Assumes prior familiarity with loops and variables.',
    analysis_confidence: 0.89,
    analysis_status: 'approved',
    analysis_description: 'Build confidence with JavaScript arrays, closures, and async debugging.',
    analysis_subject: 'Programming',
    analysis_keyword: 'javascript, arrays, debugging',
    analysis_difficulty: 'Intermediate',
    analysis_resource_type: 'Other',
    analysis_timestamp: '2026-11-10T10:10:00.000Z',
    assessment_version: 1,
    created_at: '2026-11-03T08:00:00.000Z'
  },
  {
    id: 4,
    title: 'Distributed Database Systems',
    subject: 'Computer Science',
    keyword: 'sql, postgresql, consensus, replication, sharding',
    difficulty: 'Advanced',
    resource_type: 'Documentation',
    description: 'Deep dive into distributed consensus, replication, and PostgreSQL scaling.',
    url: 'https://example.edu/ssr/distributed-databases',
    topics: ['Raft', 'Sharding', 'PostgreSQL'],
    prerequisites: ['Relational SQL', 'Operating Systems'],
    difficulty_reason: 'Covers distributed systems theory and replication protocols.',
    analysis_confidence: 0.91,
    analysis_status: 'approved',
    analysis_description: 'Deep dive into distributed consensus, replication, and PostgreSQL scaling.',
    analysis_subject: 'Computer Science',
    analysis_keyword: 'postgresql, replication, sharding',
    analysis_difficulty: 'Advanced',
    analysis_resource_type: 'Documentation',
    analysis_timestamp: '2026-11-10T10:15:00.000Z',
    assessment_version: 1,
    created_at: '2026-11-04T08:00:00.000Z'
  },
  {
    id: 5,
    title: 'Unassessed CSS Grid Reference',
    subject: 'Web Development',
    keyword: 'css, grid, layout',
    difficulty: 'Beginner',
    resource_type: 'Article / Guide',
    description: 'Quick visual reference for CSS Grid track sizing and areas.',
    url: 'https://example.edu/ssr/css-grid-reference',
    topics: ['Rust Ownership'], // Unapproved metadata — must NOT leak into discovery/context
    prerequisites: ['Quantum Physics'],
    difficulty_reason: null,
    analysis_confidence: null,
    analysis_status: 'none',
    analysis_timestamp: null,
    assessment_version: 0,
    created_at: '2026-11-05T08:00:00.000Z'
  }
];

function cloneResources(list = SAMPLE_RESOURCES) {
  return list.map((item) => ({
    ...item,
    topics: Array.isArray(item.topics) ? [...item.topics] : [],
    prerequisites: Array.isArray(item.prerequisites) ? [...item.prerequisites] : []
  }));
}

const VALID_NEW_RESOURCE = {
  title: 'Node.js Testing Workshop',
  subject: 'Web Development',
  keyword: 'nodejs, testing, vitest, supertest',
  difficulty: 'Intermediate',
  resource_type: 'Interactive Lab',
  description: 'Practical unit and HTTP integration testing strategies for Express apps.',
  url: 'https://example.edu/ssr/nodejs-testing-workshop'
};

const VALID_AI_ANALYSIS_OUTPUT = {
  description: 'Practical unit and HTTP integration testing strategies for Express apps.',
  subject: 'Web Development',
  topics: ['Unit Testing', 'Integration Testing', 'Supertest'],
  keywords: ['nodejs', 'testing', 'vitest', 'supertest'],
  difficulty: 'Intermediate',
  prerequisites: ['JavaScript fundamentals', 'Express basics'],
  resource_type: 'Tutorial',
  difficulty_reason: 'Requires foundational knowledge of Express routing and async JS.',
  confidence: 0.9
};

module.exports = {
  SAMPLE_RESOURCES,
  cloneResources,
  VALID_NEW_RESOURCE,
  VALID_AI_ANALYSIS_OUTPUT
};
