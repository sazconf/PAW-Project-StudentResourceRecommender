/**
 * Resource Analysis Integration — Unit Tests (Mocked Gemini and PostgreSQL)
 *
 * Run with:   node tests/legacy/resourceIntegration.test.js
 */

require('dotenv').config();

const http = require('http');
const realAnalysisService = require('../../services/resourceAnalysis.service');

const resourceModelPath = require.resolve('../../models/resourceModel');
const analysisServicePath = require.resolve('../../services/resourceAnalysis.service');
const resourceModelOriginal = require.cache[resourceModelPath];
const analysisServiceOriginal = require.cache[analysisServicePath];

const validAnalysis = {
  description: 'A practical introduction to network fundamentals and common protocols.',
  subject: 'Computer Networking',
  topics: ['network fundamentals', 'protocols'],
  keywords: ['networking', 'TCP/IP', 'protocols'],
  difficulty: 'Beginner',
  prerequisites: ['Basic computer literacy'],
  resource_type: 'Tutorial',
  difficulty_reason: 'The resource introduces foundational concepts.',
  confidence: 0.91
};

let analysisShouldFail = false;
let databaseShouldFail = false;
let lastCreate;
let lastUpdate;

const resourceRow = {
  id: 1,
  title: 'Networking Fundamentals',
  subject: 'Computer Networking',
  keyword: 'networking, TCP/IP, protocols',
  difficulty: 'Beginner',
  resource_type: 'Tutorial',
  description: validAnalysis.description,
  url: 'https://example.com/networking',
  topics: validAnalysis.topics,
  prerequisites: validAnalysis.prerequisites,
  difficulty_reason: validAnalysis.difficulty_reason,
  analysis_confidence: validAnalysis.confidence,
  analysis_status: 'approved'
};

let resources = [resourceRow];
let passCount = 0;
let failCount = 0;

function assertTest(condition, testName) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passCount++;
  } else {
    console.error(`  ✗ FAIL: ${testName}`);
    failCount++;
  }
}

function mockError(type, message) {
  return new realAnalysisService.ResourceAnalysisError(type, message);
}

require.cache[analysisServicePath] = {
  id: analysisServicePath,
  filename: analysisServicePath,
  loaded: true,
  exports: {
    ...realAnalysisService,
    analyzeResource: async function (input) {
      realAnalysisService.validateResourceInput(input);
      if (analysisShouldFail) {
        throw mockError('GEMINI_ERROR', 'raw Gemini failure');
      }
      return validAnalysis;
    }
  }
};

require.cache[resourceModelPath] = {
  id: resourceModelPath,
  filename: resourceModelPath,
  loaded: true,
  exports: {
    findAll: async function () {
      if (databaseShouldFail) throw new Error('raw database failure');
      return resources;
    },
    findById: async function (id) {
      if (databaseShouldFail) throw new Error('raw database failure');
      return resources.find((resource) => resource.id === Number(id)) || null;
    },
    create: async function (data) {
      lastCreate = data;
      if (databaseShouldFail) throw new Error('raw database failure');
      const created = { ...resourceRow, ...data, id: 2 };
      resources = [...resources, created];
      return created;
    },
    update: async function (id, data) {
      lastUpdate = data;
      if (databaseShouldFail) throw new Error('raw database failure');
      const existing = resources.find((resource) => resource.id === Number(id));
      if (!existing) return null;
      const updated = { ...existing, ...data };
      resources = resources.map((resource) => resource.id === Number(id) ? updated : resource);
      return updated;
    },
    delete: async function (id) {
      if (databaseShouldFail) throw new Error('raw database failure');
      const existing = resources.find((resource) => resource.id === Number(id));
      resources = resources.filter((resource) => resource.id !== Number(id));
      return existing || null;
    }
  }
};

[
  '../../controllers/apiController',
  '../../routes/apiRoutes',
  '../../controllers/chatController',
  '../../routes/chatRoutes',
  '../../app'
].forEach((modulePath) => {
  delete require.cache[require.resolve(modulePath)];
});

const app = require('../../app');

function request(server, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const postData = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: server.address().port,
        path: urlPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {})
        }
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let parsed;
          try {
            parsed = JSON.parse(data);
          } catch (error) {
            parsed = data;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

function resetState() {
  analysisShouldFail = false;
  databaseShouldFail = false;
  lastCreate = null;
  lastUpdate = null;
  resources = [resourceRow];
}

async function runTests() {
  const server = app.listen(0);
  try {
    console.log('=== Resource Analysis Backend Integration Tests ===\n');

    console.log('[1] Analysis endpoint');
    resetState();
    const analyzeResponse = await request(server, 'POST', '/api/resources/analyze', {
      title: 'Networking Fundamentals',
      description: 'A practical introduction to network fundamentals and common protocols.',
      url: 'https://example.com/networking'
    });
    assertTest(analyzeResponse.status === 200, 'Successful analysis returns HTTP 200');
    assertTest(analyzeResponse.body.status === 'success', 'Analysis returns success status');
    assertTest(analyzeResponse.body.data.difficulty === 'Beginner', 'Analysis returns structured metadata');

    console.log('\n[2] Analysis request validation and failure');
    const missingTitle = await request(server, 'POST', '/api/resources/analyze', {
      description: 'Description'
    });
    assertTest(missingTitle.status === 400, 'Missing title returns HTTP 400');
    const invalidUrl = await request(server, 'POST', '/api/resources/analyze', {
      title: 'Title',
      description: 'Description',
      url: 'not-a-url'
    });
    assertTest(invalidUrl.status === 400, 'Invalid URL returns HTTP 400');
    analysisShouldFail = true;
    const failedAnalysis = await request(server, 'POST', '/api/resources/analyze', {
      title: 'Title',
      description: 'Description'
    });
    assertTest(failedAnalysis.status === 502, 'Gemini failure returns HTTP 502');
    assertTest(
      !JSON.stringify(failedAnalysis.body).includes('raw Gemini failure'),
      'Gemini internals are not exposed'
    );

    console.log('\n[3] Approved metadata during create');
    resetState();
    const approvedCreate = await request(server, 'POST', '/api/resources', {
      title: 'Networking Fundamentals',
      url: 'https://example.com/networking',
      analysis: { status: 'approved', metadata: validAnalysis }
    });
    assertTest(approvedCreate.status === 201, 'Approved metadata can create a resource');
    assertTest(lastCreate.subject === validAnalysis.subject, 'Approved subject is accepted');
    assertTest(lastCreate.keyword === validAnalysis.keywords.join(', '), 'Keywords map to existing keyword field');
    assertTest(lastCreate.analysisMetadata.confidence === validAnalysis.confidence, 'Analysis confidence is passed to the model');

    const invalidMetadata = {
      ...validAnalysis,
      difficulty: 'Expert',
      resource_type: 'Unknown Type',
      topics: 'not-an-array'
    };
    const invalidCreate = await request(server, 'POST', '/api/resources', {
      title: 'Invalid metadata',
      url: 'https://example.com/invalid',
      analysis: { status: 'approved', metadata: invalidMetadata }
    });
    assertTest(invalidCreate.status === 400, 'Invalid approved metadata returns HTTP 400');

    console.log('\n[4] Approval and backward compatibility');
    resetState();
    const legacyCreate = await request(server, 'POST', '/api/resources', {
      title: 'Legacy Resource',
      subject: 'Programming',
      keyword: 'javascript',
      difficulty: 'Beginner',
      resource_type: 'Course',
      description: 'Legacy resource description',
      url: 'https://example.com/legacy'
    });
    assertTest(legacyCreate.status === 201, 'Create without AI metadata still succeeds');
    assertTest(lastCreate.analysisMetadata === null, 'Legacy create does not persist analysis metadata');

    const suggestedCreate = await request(server, 'POST', '/api/resources', {
      title: 'Suggested Resource',
      subject: 'Programming',
      keyword: 'javascript',
      difficulty: 'Beginner',
      resource_type: 'Course',
      description: 'Suggested resource description',
      url: 'https://example.com/suggested',
      analysis: { status: 'suggested', metadata: validAnalysis }
    });
    assertTest(suggestedCreate.status === 201, 'Suggested analysis does not block resource creation');
    assertTest(lastCreate.analysisMetadata === null, 'Suggested analysis is not persisted automatically');

    console.log('\n[5] Approved metadata during update');
    resetState();
    const approvedUpdate = await request(server, 'PUT', '/api/resources/1', {
      title: 'Updated Networking Fundamentals',
      subject: 'Computer Networking',
      keyword: 'networking',
      difficulty: 'Intermediate',
      resource_type: 'Tutorial',
      description: 'Updated description',
      url: 'https://example.com/updated',
      analysis: { status: 'approved', metadata: validAnalysis }
    });
    assertTest(approvedUpdate.status === 200, 'Approved metadata can update a resource');
    assertTest(lastUpdate.analysisMetadata.resource_type === 'Tutorial', 'Update forwards approved metadata');

    console.log('\n[6] Database failures and CRUD regression');
    resetState();
    const listResponse = await request(server, 'GET', '/api/resources');
    assertTest(listResponse.status === 200, 'Existing resource listing still works');
    const getResponse = await request(server, 'GET', '/api/resources/1');
    assertTest(getResponse.status === 200, 'Existing resource lookup still works');
    databaseShouldFail = true;
    const databaseFailure = await request(server, 'POST', '/api/resources', {
      title: 'Database failure',
      subject: 'Programming',
      keyword: 'test',
      difficulty: 'Beginner',
      resource_type: 'Course',
      description: 'Description',
      url: 'https://example.com/failure'
    });
    assertTest(databaseFailure.status === 500, 'Database failure returns HTTP 500');
    assertTest(databaseFailure.body.message === 'Internal server error', 'Database internals are not exposed');

    console.log('\n========================================');
    console.log(` Resource Integration Tests: ${passCount} passed, ${failCount} failed`);
    console.log('========================================');
    if (failCount > 0) process.exitCode = 1;
  } catch (error) {
    console.error('\nTest runner error:', error.message);
    process.exitCode = 1;
  } finally {
    server.close();
    if (resourceModelOriginal) require.cache[resourceModelPath] = resourceModelOriginal;
    else delete require.cache[resourceModelPath];
    if (analysisServiceOriginal) require.cache[analysisServicePath] = analysisServiceOriginal;
    else delete require.cache[analysisServicePath];
  }
}

runTests();
