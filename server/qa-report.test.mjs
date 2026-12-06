import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createQaReportSnapshot,
  toQaReportCsv,
  toQaReportDocx,
  toQaReportMarkdown,
  toQaReportMarkdownPackage
} from './qa-report.mjs';
import { createPostmanEvidencePng } from './postman/evidence-png.mjs';

const projectId = 'c0c6a9c5-86aa-4ac7-a2af-89eb49225ca1';
const requirementId = 'e56ad64c-0c1a-4a80-9c79-72b6b838d735';
const caseId = 'f7d01bc5-2097-4e31-b50d-6ef324aac112';
const runId = '9bcb428c-b3e6-49bb-b7f2-4c7f7c81502e';
const timestamp = '2026-12-05T12:00:00.000Z';

function project() {
  return {
    id: projectId,
    name: 'Local QA project',
    organization: 'QA team',
    description: 'Project description',
    qaLead: 'QA lead',
    environment: 'Local',
    softwareVersion: '1.0',
    cycle: 'Cycle 1'
  };
}

function domainData() {
  return {
    requirements: [{
      id: requirementId,
      projectId,
      key: 'REQ-001',
      title: 'Validate local booking',
      description: 'The service should book locally.',
      priority: 'high',
      status: 'approved',
      acceptanceCriteria: ['A second booking is rejected.'],
      createdAt: timestamp,
      updatedAt: timestamp
    }],
    testCases: [{
      id: caseId,
      projectId,
      key: 'TC-001',
      title: 'Reject duplicate',
      preconditions: 'An existing booking exists.',
      steps: ['Submit the same booking.'],
      expected: 'The request is rejected.',
      priority: 'high',
      kind: 'negative',
      requirementIds: [requirementId],
      status: 'active',
      createdAt: timestamp,
      updatedAt: timestamp
    }],
    manualExecutions: [{
      id: runId,
      projectId,
      testCaseId: caseId,
      outcome: 'failed',
      actualResult: 'Bearer sensitive-token-value was exposed.',
      notes: 'Password=secret-value',
      executedBy: 'QA',
      executedAt: timestamp,
      retestOfRunId: null
    }],
    defects: [{
      id: 'a1b289eb-0e19-47f9-b0a2-f975b44bd940',
      projectId,
      key: 'BUG-001',
      title: 'Duplicate accepted',
      description: 'The second request is accepted.',
      severity: 'critical',
      priority: 'high',
      status: 'open',
      requirementIds: [requirementId],
      testCaseIds: [caseId],
      createdAt: timestamp,
      updatedAt: timestamp
    }],
    apiRunLinks: [{
      id: '6efc58a1-8c76-488d-96a2-4d6142df42d7',
      projectId,
      historyExecutionId: '4bf8d7f0-9721-420a-b604-50e7c44b5341',
      testCaseIds: [caseId],
      requestMappings: [{
        requestIndex: 0,
        fingerprint: 'a'.repeat(64),
        testCaseIds: [caseId]
      }],
      linkedAt: timestamp
    }]
  };
}

function createReport(overrides = {}) {
  return createQaReportSnapshot({
    project: project(),
    domainData: domainData(),
    historyRecords: [{
      id: '4bf8d7f0-9721-420a-b604-50e7c44b5341',
      collectionName: 'Local API',
      executedAt: timestamp,
      status: 'failed',
      requests: 2,
      requestErrors: 0,
      assertions: 3,
      passed: 2,
      failed: 1,
      durationMs: 120,
      averageResponseMs: null,
      successRate: null,
      exitCode: 1,
      engine: 'postman-cli',
      requestResults: [{
        name: 'GET health',
        method: 'GET',
        status: 'assertion-failed',
        statusCode: 200,
        durationMs: 40,
        assertions: [{ name: 'Response status is 503', status: 'failed' }],
        errors: []
      }]
    }],
    createdBy: 'Reviewer',
    exclusions: ['External service was excluded.'],
    conclusion: 'Further review is required.',
    recommendations: ['Repeat the failed case after the defect is corrected.'],
    ...overrides
  });
}

function storedZipEntries(buffer) {
  const entries = new Map();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const contentStart = nameStart + nameLength + extraLength;
    const name = buffer.toString('utf8', nameStart, nameStart + nameLength);
    entries.set(name, buffer.subarray(contentStart, contentStart + compressedSize).toString('utf8'));
    offset = contentStart + compressedSize;
  }
  return entries;
}

test('Builds a truthful, sanitized project report from stored records', () => {
  const report = createReport();
  assert.equal(report.summary.requirements, 1);
  assert.equal(report.summary.approvedRequirements, 1);
  assert.equal(report.summary.failedCases, 1);
  assert.equal(report.summary.manualSuccessRate, 0);
  assert.equal(report.summary.postmanRuns, 1);
  assert.deepEqual(report.apiRuns[0].linkedTestCases, [{
    key: 'TC-001',
    title: 'Reject duplicate',
    requirementKeys: ['REQ-001']
  }]);
  assert.equal(report.apiRuns[0].requestMappings[0].linkedTestCases[0].key, 'TC-001');
  assert.equal(report.apiRuns[0].result.averageResponseMs, null);
  assert.equal(report.apiRuns[0].result.requestResults[0].statusCode, 200);
  assert.match(report.testCases[0].executions[0].actualResult, /Bearer \[redacted\]/);
  assert.doesNotMatch(report.testCases[0].executions[0].actualResult, /sensitive-token-value/);
  assert.match(report.testCases[0].executions[0].notes, /password: \[redacted\]/i);
  assert.equal(report.approval.status, 'draft');
  assert.equal(report.limitations.length >= 3, true);

  const withEvidence = createReport({
    evidences: [{
      fileName: 'evidence.txt',
      mediaType: 'text/plain',
      sizeBytes: 4,
      sha256: 'a'.repeat(64),
      linkedEntityType: 'testCase',
      entityId: caseId,
      uploadedAt: timestamp,
      uploadedBy: 'QA'
    }]
  });
  assert.equal(withEvidence.evidences[0].linkedEntityId, caseId);
});

test('Leaves unavailable metrics null and documents a missing Postman record', () => {
  const emptyDomain = domainData();
  emptyDomain.manualExecutions = [];
  const report = createReport({
    domainData: emptyDomain,
    historyRecords: []
  });
  assert.equal(report.summary.manualSuccessRate, null);
  assert.equal(report.apiRuns[0].result, null);
  assert.match(report.limitations.join(' '), /ya no está disponible/);
});

test('Exports formula-safe CSV and a valid DOCX package', () => {
  const report = createReport({
    project: { ...project(), name: '=HYPERLINK("https://bad.example")' }
  });
  const csv = toQaReportCsv(report);
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /Ejecución manual/);
  assert.match(csv, /Recomendación/);
  const docx = toQaReportDocx({
    id: 'b6bfcd1d-b801-4260-8d48-26447c1a4652',
    projectId,
    version: 1,
    title: 'QA report',
    createdAt: timestamp,
    createdBy: 'Reviewer',
    status: 'draft',
    snapshot: report,
    reviews: []
  });
  assert.equal(docx.readUInt32LE(0), 0x04034b50);
  assert.ok(docx.includes(Buffer.from('[Content_Types].xml')));
  assert.ok(docx.includes(Buffer.from('word/document.xml')));
  assert.ok(docx.includes(Buffer.from('INFORME TÉCNICO DE ASEGURAMIENTO DE CALIDAD')));
  const entries = storedZipEntries(docx);
  assert.match(entries.get('word/document.xml') ?? '', /QA report/);
  assert.match(entries.get('word/document.xml') ?? '', /w:type="page"/);
  assert.match(entries.get('word/header1.xml') ?? '', /TESTPILOT AI/);
  assert.match(entries.get('word/footer1.xml') ?? '', /LUMBSDEN/);
  assert.match(entries.get('word/footer1.xml') ?? '', /NUMPAGES/);
  assert.match(entries.get('word/document.xml') ?? '', /Repeat the failed case/);
});

test('Embeds verified PNG evidence in DOCX and the GitHub Markdown evidence package', () => {
  const evidenceId = 'a4d8744c-9e03-4a56-92b8-8ba58747cc81';
  const bytes = createPostmanEvidencePng({
    record: {
      id: '10816a9e-d90b-45c6-b781-be3b50bfd497',
      executedAt: timestamp,
      requestResults: [{
        name: 'GET health',
        method: 'GET',
        status: 'passed',
        statusCode: 200,
        durationMs: 12,
        assertions: [{ name: 'HTTP 2xx', status: 'passed' }],
        errors: []
      }],
      requests: 1,
      assertions: 1,
      passed: 1,
      failed: 0,
      status: 'passed'
    },
    collection: {
      name: 'Local test',
      requests: [{ name: 'GET health', url: 'http://127.0.0.1:3001/api/health' }]
    }
  });
  const report = createReport({
    evidences: [{
      id: evidenceId,
      fileName: 'postman-evidence.png',
      mediaType: 'image/png',
      sizeBytes: bytes.length,
      sha256: 'a'.repeat(64),
      entityType: 'apiRun',
      entityId: '6efc58a1-8c76-488d-96a2-4d6142df42d7',
      uploadedAt: timestamp,
      uploadedBy: 'TestPilot AI'
    }]
  });
  const evidenceFiles = [{
    id: evidenceId,
    fileName: 'postman-evidence.png',
    mediaType: 'image/png',
    bytes
  }];
  const docx = toQaReportDocx({
    id: 'b6bfcd1d-b801-4260-8d48-26447c1a4652',
    projectId,
    version: 1,
    title: 'QA report',
    createdAt: timestamp,
    createdBy: 'Reviewer',
    status: 'draft',
    snapshot: report,
    reviews: []
  }, evidenceFiles);
  assert.ok(docx.includes(bytes));
  assert.ok(docx.includes(Buffer.from('rIdImage1')));

  const markdownZip = toQaReportMarkdownPackage(report, evidenceFiles);
  const entries = storedZipEntries(markdownZip);
  assert.equal(entries.has('README.md'), true);
  assert.equal(entries.has(`evidence/${evidenceId}.png`), true);
  assert.match(entries.get('README.md'), /!\[postman\\-evidence\\\.png\]\(evidence\//);
  assert.ok(markdownZip.includes(bytes));
});

test('Exports a complete sanitized GitHub-flavored Markdown snapshot', () => {
  const snapshot = createReport({
    project: {
      ...project(),
      name: '<script>alert(1)</script> | Proyecto',
      description: 'Descripción con `backticks` y | separadores.'
    },
    domainData: {
      ...domainData(),
      defects: [{
        ...domainData().defects[0],
        reproductionSteps: 'Paso uno\nPaso dos',
        expectedResult: 'Respuesta correcta',
        observedResult: 'Respuesta incorrecta'
      }]
    },
    evidences: [{
      fileName: 'evidence.png',
      mediaType: 'image/png',
      sizeBytes: 16,
      sha256: 'a'.repeat(64),
      linkedEntityType: 'testCase',
      entityId: caseId,
      uploadedAt: timestamp,
      uploadedBy: 'QA'
    }]
  });
  const markdown = toQaReportMarkdown({
    ...snapshot,
    report: {
      id: 'b6bfcd1d-b801-4260-8d48-26447c1a4652',
      version: 3,
      title: 'Informe técnico con un título personalizado extenso',
      createdAt: timestamp
    },
    approval: {
      status: 'draft',
      submittedAt: null,
      reviews: []
    }
  });
  assert.match(markdown, /^# Informe técnico con un título personalizado extenso/m);
  assert.match(markdown, /## 3\. Requisitos y criterios de aceptación/);
  assert.match(markdown, /## 4\. Casos manuales, resultados y retesting/);
  assert.match(markdown, /## 5\. Ejecuciones API \(Postman\)/);
  assert.match(markdown, /## 6\. Defectos/);
  assert.match(markdown, /## 7\. Evidencias y referencias/);
  assert.match(markdown, /## 8\. Matriz de trazabilidad/);
  assert.match(markdown, /## 11\. Estado documental y aprobación humana/);
  assert.match(markdown, /Repeat the failed case/);
  assert.match(markdown, /LUMBSDEN/);
  assert.match(markdown, /&lt;script&gt;/);
  assert.doesNotMatch(markdown, /<script>/i);
  assert.match(markdown, /\\\|/);
  assert.match(markdown, /GMT|UTC/);
});
