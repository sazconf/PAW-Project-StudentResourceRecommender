const fs = require('fs');
const path = require('path');
const {
  discoverResources
} = require('../services/resourceDiscovery.service');

const datasetPath = path.join(__dirname, 'resourceDiscovery.dataset.json');
const fixturesPath = path.join(__dirname, 'resourceDiscovery.fixtures.json');

function loadEvaluationData() {
  return {
    dataset: JSON.parse(fs.readFileSync(datasetPath, 'utf8')),
    fixtures: JSON.parse(fs.readFileSync(fixturesPath, 'utf8'))
  };
}

function validateEvaluationData(dataset, fixtures) {
  if (!Array.isArray(dataset) || dataset.length < 12) {
    throw new Error('Evaluation dataset must contain at least 12 queries.');
  }
  if (!Array.isArray(fixtures) || fixtures.length === 0) {
    throw new Error('Evaluation fixtures must contain at least one resource.');
  }

  const fixtureIds = new Set(fixtures.map((resource) => resource.id));
  const queryIds = new Set();
  dataset.forEach((entry) => {
    if (!entry.id || queryIds.has(entry.id)) {
      throw new Error('Evaluation query IDs must be unique and non-empty.');
    }
    queryIds.add(entry.id);
    if (typeof entry.query !== 'string' || entry.query.trim() === '') {
      throw new Error(`Evaluation query ${entry.id} is missing query text.`);
    }
    if (!entry.expectedIntent || !Array.isArray(entry.expectedRelevantIds)) {
      throw new Error(`Evaluation query ${entry.id} is missing expected intent or relevant IDs.`);
    }
    const expectedIds = new Set(entry.expectedRelevantIds);
    const unexpectedIds = new Set(entry.unexpectedResourceIds || []);
    if ([...expectedIds].some((id) => !fixtureIds.has(id))) {
      throw new Error(`Evaluation query ${entry.id} references an unknown relevant fixture.`);
    }
    if ([...unexpectedIds].some((id) => !fixtureIds.has(id))) {
      throw new Error(`Evaluation query ${entry.id} references an unknown irrelevant fixture.`);
    }
    if ([...expectedIds].some((id) => unexpectedIds.has(id))) {
      throw new Error(`Evaluation query ${entry.id} marks a fixture both relevant and irrelevant.`);
    }
  });
}

function calculateMetrics(results) {
  const relevantResults = results.filter((result) => result.expectedRelevantIds.length > 0);
  const noResultResults = results.filter((result) => result.expectedNoResults);
  const totalRelevantSlots = relevantResults.length * 5;
  const relevantHits = relevantResults.reduce(
    (total, result) => total + result.relevantIds.length,
    0
  );
  const expectedRelevantCount = relevantResults.reduce(
    (total, result) => total + result.expectedRelevantIds.length,
    0
  );
  const reciprocalRanks = relevantResults.map((result) => {
    const firstRelevantIndex = result.top5.findIndex((resource) =>
      result.expectedRelevantIds.includes(resource.id)
    );
    return firstRelevantIndex === -1 ? 0 : 1 / (firstRelevantIndex + 1);
  });

  return {
    precisionAt5: totalRelevantSlots === 0 ? 0 : relevantHits / totalRelevantSlots,
    recallAt5: expectedRelevantCount === 0 ? 0 : relevantHits / expectedRelevantCount,
    meanReciprocalRank:
      reciprocalRanks.length === 0
        ? 0
        : reciprocalRanks.reduce((sum, value) => sum + value, 0) / reciprocalRanks.length,
    queryCoverage:
      relevantResults.length === 0
        ? 0
        : relevantResults.filter((result) => result.relevantIds.length > 0).length /
          relevantResults.length,
    noResultAccuracy:
      noResultResults.length === 0
        ? 0
        : noResultResults.filter((result) => result.top5.length === 0).length /
          noResultResults.length,
    unexpectedResultRate:
      results.length === 0
        ? 0
        : results.filter((result) => result.unexpectedIds.length > 0).length / results.length
  };
}

async function evaluateDataset(dataset, fixtures) {
  const results = [];
  for (const entry of dataset) {
    const discovery = await discoverResources(entry.query, {
      interpretQuery: async () => entry.expectedIntent,
      findResources: async () => fixtures
    });
    const top5 = discovery.resources.slice(0, 5);
    const relevantIds = top5
      .filter((resource) => entry.expectedRelevantIds.includes(resource.id))
      .map((resource) => resource.id);
    const unexpectedIds = top5
      .filter((resource) => (entry.unexpectedResourceIds || []).includes(resource.id))
      .map((resource) => resource.id);

    results.push({
      id: entry.id,
      query: entry.query,
      expectedRelevantIds: entry.expectedRelevantIds,
      expectedNoResults: Boolean(entry.expectedNoResults),
      top5,
      relevantIds,
      unexpectedIds
    });
  }
  return results;
}

async function runEvaluation() {
  const { dataset, fixtures } = loadEvaluationData();
  validateEvaluationData(dataset, fixtures);
  const results = await evaluateDataset(dataset, fixtures);
  const metrics = calculateMetrics(results);

  console.log('=== Resource Discovery Evaluation ===');
  console.log(`Queries: ${dataset.length}`);
  console.log(`Fixtures: ${fixtures.length}`);
  results.forEach((result, index) => {
    console.log(`\n[${index + 1}] ${result.query}`);
    if (result.top5.length === 0) {
      console.log('  Top 5: (empty)');
    } else {
      result.top5.forEach((resource, resourceIndex) => {
        console.log(
          `  ${resourceIndex + 1}. #${resource.id} ${resource.title} — ` +
          `${resource.relevanceScore}% — ${resource.recommendationReason}`
        );
      });
    }
    console.log(`  Expected relevant in top 5: ${result.relevantIds.join(', ') || 'none'}`);
    console.log(`  Unexpected results: ${result.unexpectedIds.join(', ') || 'none'}`);
  });

  console.log('\n=== Metrics ===');
  Object.entries(metrics).forEach(([name, value]) => {
    console.log(`${name}: ${(value * 100).toFixed(1)}%`);
  });
  return { results, metrics };
}

if (require.main === module) {
  runEvaluation().catch((error) => {
    console.error(`Evaluation failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  loadEvaluationData,
  validateEvaluationData,
  calculateMetrics,
  evaluateDataset,
  runEvaluation
};
