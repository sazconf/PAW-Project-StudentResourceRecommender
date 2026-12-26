/**
 * Evaluation dataset and metric tests.
 *
 * Run with: node tests/legacy/resourceEvaluation.test.js
 */

const {
  loadEvaluationData,
  validateEvaluationData,
  calculateMetrics,
  evaluateDataset
} = require('../../evaluation/runResourceDiscoveryEvaluation');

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
  console.log('=== Resource Discovery Evaluation Tests ===\n');
  const { dataset, fixtures } = loadEvaluationData();

  validateEvaluationData(dataset, fixtures);
  assertTest(dataset.length >= 12, 'Dataset contains at least 12 queries');
  assertTest(
    dataset.some((entry) => entry.expectedNoResults),
    'Dataset includes a no-result query'
  );
  assertTest(
    dataset.some((entry) => entry.expectedIntent.difficulty === 'Beginner') &&
      dataset.some((entry) => entry.expectedIntent.difficulty === 'Advanced'),
    'Dataset covers beginner and advanced intent'
  );

  const results = await evaluateDataset(dataset, fixtures);
  const metrics = calculateMetrics(results);
  assertTest(results.length === dataset.length, 'Runner evaluates every dataset query');
  assertTest(metrics.precisionAt5 >= 0 && metrics.precisionAt5 <= 1, 'Precision@5 is bounded');
  assertTest(metrics.recallAt5 >= 0 && metrics.recallAt5 <= 1, 'Recall@5 is bounded');
  assertTest(metrics.meanReciprocalRank >= 0 && metrics.meanReciprocalRank <= 1, 'MRR is bounded');

  console.log('\n========================================');
  console.log(` Resource Evaluation Tests: ${passCount} passed, ${failCount} failed`);
  console.log('========================================');
  if (failCount > 0) process.exitCode = 1;
}

runTests().catch((error) => {
  console.error('Test runner error:', error);
  process.exitCode = 1;
});
