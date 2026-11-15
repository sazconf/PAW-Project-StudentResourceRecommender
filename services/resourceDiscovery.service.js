const ResourceModel = require('../models/resourceModel');
const {
  interpretLearningQuery
} = require('./queryUnderstanding.service');

const MAX_RESULTS = 10;
const WEAK_MATCH_TOKENS = new Set([
  'advanced',
  'basic',
  'build',
  'coding',
  'data',
  'equations',
  'help',
  'improve',
  'knowledge',
  'learn',
  'learning',
  'practice',
  'resource',
  'resources',
  'study',
  'understanding'
]);

function tokenize(value) {
  return String(value || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);
}

function uniqueTokens(values) {
  return Array.from(new Set(values.flatMap((value) => tokenize(value))));
}

function meaningfulTokens(values) {
  return uniqueTokens(values).filter((token) => !WEAK_MATCH_TOKENS.has(token));
}

function overlapRatio(needles, haystack) {
  const requested = new Set(needles);
  const available = new Set(haystack);
  if (requested.size === 0 || available.size === 0) return 0;
  let matches = 0;
  requested.forEach((token) => {
    if (available.has(token)) matches++;
  });
  return matches / requested.size;
}

function approvedMetadata(resource) {
  if (resource.analysis_status !== 'approved') {
    return {
      topics: [],
      prerequisites: []
    };
  }
  return {
    topics: Array.isArray(resource.topics) ? resource.topics : [],
    prerequisites: Array.isArray(resource.prerequisites) ? resource.prerequisites : []
  };
}

function difficultyScore(preference, difficulty) {
  if (!preference || preference === 'Unknown') return 0.5;
  const normalized = String(difficulty || '').toLowerCase();
  if (normalized === preference.toLowerCase()) return 1;
  if (preference === 'Beginner') {
    return normalized === 'Advanced' ? 0.15 : 0.65;
  }
  if (preference === 'Advanced') {
    return normalized === 'Beginner' ? 0.3 : 0.7;
  }
  return normalized === 'Beginner' ? 0.6 : 0.7;
}

function prerequisiteScore(preference, resourceDifficulty, prerequisites) {
  if (preference !== 'Beginner') return 0.5;
  if (String(resourceDifficulty || '').toLowerCase() === 'advanced') return 0.1;
  return prerequisites.length === 0 ? 0.9 : 0.55;
}

function scoreResource(resource, intent) {
  const metadata = approvedMetadata(resource);
  const subjectTokens = tokenize(resource.subject);
  const topicTokens = meaningfulTokens(metadata.topics);
  const keywordTokens = meaningfulTokens([
    resource.keyword,
    ...metadata.topics,
    ...metadata.prerequisites
  ]);
  const intentSubjectTokens = tokenize(intent.subject);
  const intentTopicTokens = meaningfulTokens(intent.topics);
  const intentKeywordTokens = meaningfulTokens(intent.keywords);
  const intentTerms = meaningfulTokens([
    intent.subject,
    ...intent.topics,
    ...intent.keywords,
    intent.learning_goal
  ]);
  const specificIntentTokens = meaningfulTokens([...intent.topics, ...intent.keywords]);
  const subjectTokenSet = new Set(intentSubjectTokens);
  const hasSpecificTerms = specificIntentTokens.some(
    (token) => !subjectTokenSet.has(token)
  );

  const subject = intentSubjectTokens.length
    ? overlapRatio(intentSubjectTokens, subjectTokens)
    : overlapRatio(intentTopicTokens, subjectTokens);
  const topics = overlapRatio(intentTopicTokens, topicTokens);
  const keywords = overlapRatio(intentKeywordTokens, keywordTokens);
  const description = overlapRatio(intentTerms, meaningfulTokens([resource.description]));
  const learningGoalMatch = overlapRatio(
    meaningfulTokens([intent.learning_goal]),
    meaningfulTokens([resource.description])
  );
  const difficulty = difficultyScore(intent.difficulty, resource.difficulty);
  const prerequisites = prerequisiteScore(
    intent.difficulty,
    resource.difficulty,
    metadata.prerequisites
  );
  const content = subject * 0.3 + topics * 0.25 + keywords * 0.2 + description * 0.15;
  const score = content + difficulty * 0.07 + prerequisites * 0.03;
  const hasSpecificContentMatch =
    topics > 0 ||
    keywords >= 0.3 ||
    description > 0 ||
    (subject === 0 && learningGoalMatch > 0);
  const relevant =
    content > 0 &&
    (!hasSpecificTerms || hasSpecificContentMatch);

  return {
    score,
    relevant,
    relevanceScore: Math.round(score * 100),
    breakdown: {
      subject: Number(subject.toFixed(2)),
      topics: Number(topics.toFixed(2)),
      keywords: Number(keywords.toFixed(2)),
      description: Number(description.toFixed(2)),
      difficulty: Number(difficulty.toFixed(2)),
      prerequisites: Number(prerequisites.toFixed(2))
    },
    metadata
  };
}

function recommendationReason(resource, ranking, intent) {
  const matched = [];
  if (ranking.breakdown.subject > 0) matched.push('subject');
  if (ranking.breakdown.topics > 0) matched.push('topics');
  if (ranking.breakdown.keywords > 0) matched.push('keywords');
  if (ranking.breakdown.description > 0) matched.push('description');

  let reason = matched.length
    ? `Matches your ${matched.join(', ')}.`
    : 'Related to your learning query.';
  if (
    intent.difficulty !== 'Unknown' &&
    String(resource.difficulty || '').toLowerCase() === intent.difficulty.toLowerCase()
  ) {
    reason += ` It is ${resource.difficulty.toLowerCase()} level.`;
  } else if (intent.difficulty === 'Beginner' && resource.difficulty === 'Beginner') {
    reason += ' It is a beginner-friendly starting point.';
  }
  return reason;
}

function toDiscoveryResource(resource, ranking, intent) {
  const result = {
    ...resource,
    topics: ranking.metadata.topics,
    prerequisites: ranking.metadata.prerequisites,
    relevanceScore: ranking.relevanceScore,
    relevanceBreakdown: ranking.breakdown,
    recommendationReason: recommendationReason(resource, ranking, intent)
  };

  if (resource.analysis_status !== 'approved') {
    result.difficulty_reason = null;
    result.analysis_confidence = null;
  }
  return result;
}

async function discoverResources(query, options = {}) {
  const intent = await (options.interpretQuery || interpretLearningQuery)(query, options);
  const resources = await (options.findResources || (() => ResourceModel.findAll()))();

  const ranked = resources
    .map((resource, index) => ({
      resource,
      index,
      ranking: scoreResource(resource, intent)
    }))
    .filter((item) => item.ranking.relevant && item.ranking.score > 0.08)
    .sort(
      (a, b) => {
        if (intent.difficulty === 'Beginner') {
          const aAdvanced = String(a.resource.difficulty || '').toLowerCase() === 'advanced';
          const bAdvanced = String(b.resource.difficulty || '').toLowerCase() === 'advanced';
          if (aAdvanced !== bAdvanced) return aAdvanced ? 1 : -1;
        }
        return b.ranking.score - a.ranking.score || a.index - b.index;
      }
    )
    .slice(0, MAX_RESULTS);

  return {
    intent,
    resources: ranked.map((item) =>
      toDiscoveryResource(item.resource, item.ranking, intent)
    )
  };
}

module.exports = {
  discoverResources,
  scoreResource,
  recommendationReason,
  approvedMetadata,
  tokenize,
  MAX_RESULTS
};
