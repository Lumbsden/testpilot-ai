import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from './index.mjs';
import { QaWorkspaceStore } from './qa-store.mjs';
import { QaDomainStore } from './qa-domain-store.mjs';
import { QaDocumentStore } from './qa-document-store.mjs';
import { parsePostmanAllowedUrls } from './postman/allowed-urls.mjs';
import { validateImportedCollection } from './postman/import-validator.mjs';

const projectFields = {
  name: 'Proyecto API local',
  organization: 'Equipo QA',
  description: 'Proyecto de validación API',
  qaLead: 'QA responsable',
  environment: 'Local',
  softwareVersion: '2.0',
  cycle: 'Sprint 4'
};
const historyExecutionId = '8f34bd72-979b-4d91-b103-08d5507e92c7';

async function withApi(run, {
  fetchImpl = async () => Response.json({ models: [] }),
  importedRunner,
  postmanAllowedUrls = parsePostmanAllowedUrls('', 3001),
  historyStore = {
    getExecution: async id => id === historyExecutionId ? { id } : null
  }
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-qa-api-'));
  const server = createApi({
    qaStore: new QaWorkspaceStore({
      filePath: join(directory, 'qa-projects.json')
    }),
    qaDomainStore: new QaDomainStore({
      filePath: join(directory, 'qa-workspace.json')
    }),
    qaDocumentStore: new QaDocumentStore({
      filePath: join(directory, 'qa-documents.json')
    }),
    postmanCliCheck: async () => true,
    importedRunner,
    postmanAllowedUrls,
    historyStore,
    fetchImpl
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

const request = (base, path, method, action, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      'x-testpilot-action': action,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });

test('Requires local action header and supports create, read, update and archive', async () => {
  await withApi(async base => {
    const root = '/api/qa/projects';
    assert.equal((await fetch(`${base}${root}`)).status, 403);
    const empty = await request(base, root, 'GET', 'qa-project-read');
    assert.deepEqual((await empty.json()).projects, []);

    const createdResponse = await request(
      base,
      root,
      'POST',
      'qa-project-create',
      projectFields
    );
    assert.equal(createdResponse.status, 201);
    const created = (await createdResponse.json()).project;
    assert.equal(created.name, projectFields.name);

    const detail = await request(
      base,
      `${root}/${created.id}`,
      'GET',
      'qa-project-read'
    );
    assert.equal((await detail.json()).project.id, created.id);

    const updated = await request(
      base,
      `${root}/${created.id}`,
      'PATCH',
      'qa-project-update',
      { softwareVersion: '2.1' }
    );
    assert.equal((await updated.json()).project.softwareVersion, '2.1');

    const archived = await request(
      base,
      `${root}/${created.id}/archive`,
      'POST',
      'qa-project-archive'
    );
    assert.equal((await archived.json()).project.state, 'archived');
    assert.equal((await request(
      base,
      `${root}/${created.id}`,
      'PATCH',
      'qa-project-update',
      { name: 'Cambio prohibido' }
    )).status, 409);
  });
});

test('Provides safe local diagnostics without exposing paths or environment values', async () => {
  await withApi(async base => {
    const response = await request(
      base,
      '/api/diagnostics',
      'GET',
      'qa-diagnostics-read'
    );
    assert.equal(response.status, 200);
    const diagnostics = await response.json();

    assert.deepEqual(diagnostics.engine, {
      provider: 'ollama',
      model: 'qwen3:4b',
      defaultModel: 'qwen3:4b',
      models: [],
      available: true,
      modelAvailable: false
    });

    assert.deepEqual(diagnostics.postmanCli, { available: true });
    assert.equal(diagnostics.storage.type, 'JSON local');
    assert.equal(diagnostics.storage.projectIndexAvailable, true);
    assert.equal(diagnostics.storage.projectCount, 0);
    assert.equal(diagnostics.storage.limits.evidenceFileBytes, 5 * 1024 * 1024);
    assert.equal(JSON.stringify(diagnostics).includes('qa-projects.json'), false);
    assert.equal(JSON.stringify(diagnostics).includes('POSTMAN_CLI_ENTRY'), false);

    const denied = await fetch(`${base}/api/diagnostics`);
    assert.equal(denied.status, 403);
  });
});

test('Proposes report narrative from local project facts before the human snapshot', async () => {
  const proposal = {
    conclusion: 'La evidencia sintética muestra un caso pendiente de seguimiento.',
    recommendations: ['Revisar el resultado fallido antes de cerrar el ciclo.']
  };
  await withApi(async base => {
    const projectResponse = await request(
      base,
      '/api/qa/projects',
      'POST',
      'qa-project-create',
      projectFields
    );
    const project = (await projectResponse.json()).project;
    const denied = await fetch(
      `${base}/api/qa/projects/${project.id}/reports/narrative`,
      { method: 'POST' }
    );
    assert.equal(denied.status, 403);
    const response = await request(
      base,
      `/api/qa/projects/${project.id}/reports/narrative`,
      'POST',
      'qa-report-narrative'
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.provider, 'ollama');
    assert.equal(data.conclusion, proposal.conclusion);
    assert.deepEqual(data.recommendations, proposal.recommendations);
  }, {
    fetchImpl: async url => {
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      return Response.json({
        done: true,
        done_reason: 'stop',
        message: { content: JSON.stringify(proposal) }
      });
    }
  });
});

test('Rejects external origins and malformed project payloads', async () => {
  await withApi(async base => {
    const root = '/api/qa/projects';
    const external = await fetch(`${base}${root}`, {
      headers: { Origin: 'https://external.example' }
    });
    assert.equal(external.status, 403);
    const invalid = await request(
      base,
      root,
      'POST',
      'qa-project-create',
      { ...projectFields, arbitrary: 'not permitted' }
    );
    assert.equal(invalid.status, 400);
    const malformed = await fetch(`${base}${root}`, {
      method: 'POST',
      headers: {
        'x-testpilot-action': 'qa-project-create',
        'Content-Type': 'application/json'
      },
      body: '{invalid'
    });
    assert.equal(malformed.status, 400);
    assert.deepEqual(
      (await (await request(base, root, 'GET', 'qa-project-read')).json()).projects,
      []
    );
  });
});

test('Stores project requirements, manual retests and defects in traceable records', async () => {
  await withApi(async base => {
    const root = '/api/qa/projects';
    const createdResponse = await request(
      base,
      root,
      'POST',
      'qa-project-create',
      projectFields
    );
    const project = (await createdResponse.json()).project;
    const endpoint = `${root}/${project.id}`;

    const requirementResponse = await request(
      base,
      `${endpoint}/requirements`,
      'POST',
      'qa-requirements-create',
      {
        title: 'Control de reservas',
        description: 'Los pacientes reservan horarios disponibles.',
        priority: 'high',
        acceptanceCriteria: ['Un horario ocupado no se reserva.']
      }
    );
    assert.equal(requirementResponse.status, 201);
    const requirement = (await requirementResponse.json()).record;
    const caseResponse = await request(
      base,
      `${endpoint}/cases`,
      'POST',
      'qa-cases-create',
      {
        title: 'Rechazar un horario ocupado',
        preconditions: 'El horario ya está reservado.',
        steps: ['Intentar reservar el horario.'],
        expected: 'La segunda reserva se rechaza.',
        priority: 'high',
        kind: 'negative',
        requirementIds: [requirement.id]
      }
    );
    const testCase = (await caseResponse.json()).record;
    const executionResponse = await request(
      base,
      `${endpoint}/cases/${testCase.id}/executions`,
      'POST',
      'qa-manual-execution-create',
      {
        outcome: 'failed',
        actualResult: 'La reserva duplicada fue aceptada.',
        notes: '',
        executedBy: 'QA',
        retestOfRunId: null
      }
    );
    assert.equal(executionResponse.status, 201);
    const execution = (await executionResponse.json()).execution;
    const defectResponse = await request(
      base,
      `${endpoint}/defects`,
      'POST',
      'qa-defects-create',
      {
        title: 'Se acepta una reserva duplicada',
        description: 'La misma hora se puede confirmar dos veces.',
        severity: 'critical',
        priority: 'high',
        requirementIds: [requirement.id],
        testCaseIds: [testCase.id]
      }
    );
    assert.equal(defectResponse.status, 201);
    const linkResponse = await request(
      base,
      `${endpoint}/api-runs`,
      'POST',
      'qa-api-run-link',
      {
        historyExecutionId,
        testCaseIds: [testCase.id]
      }
    );
    assert.equal(linkResponse.status, 201);

    const retestResponse = await request(
      base,
      `${endpoint}/cases/${testCase.id}/executions`,
      'POST',
      'qa-manual-execution-create',
      {
        outcome: 'passed',
        actualResult: 'La reserva duplicada se rechazó.',
        notes: 'Revalidación posterior al cambio.',
        executedBy: 'QA',
        retestOfRunId: execution.id
      }
    );
    assert.equal(retestResponse.status, 201);
    const dashboardResponse = await request(
      base,
      `${endpoint}/dashboard`,
      'GET',
      'qa-domain-read'
    );
    const dashboard = await dashboardResponse.json();
    assert.equal(dashboard.requirements, 1);
    assert.equal(dashboard.activeCases, 1);
    assert.equal(dashboard.passedCases, 1);
    assert.equal(dashboard.openDefects, 1);
    assert.equal(dashboard.apiRunLinks, 1);

    const trace = await (await request(
      base,
      `${endpoint}/traceability`,
      'GET',
      'qa-domain-read'
    )).json();
    assert.equal(trace.requirements[0].requirement.id, requirement.id);
    assert.equal(trace.requirements[0].testCases[0].id, testCase.id);
    assert.equal(trace.requirements[0].defects.length, 1);
  });
});

test('Enforces project scope and refuses links to unavailable Postman history', async () => {
  await withApi(async base => {
    const root = '/api/qa/projects';
    const project = (await (await request(
      base,
      root,
      'POST',
      'qa-project-create',
      projectFields
    )).json()).project;
    const endpoint = `${root}/${project.id}`;
    const missingRun = await request(
      base,
      `${endpoint}/api-runs`,
      'POST',
      'qa-api-run-link',
      {
        historyExecutionId: '01234567-89ab-4cde-8123-456789abcdef',
        testCaseIds: ['01234567-89ab-4cde-8123-456789abcdef']
      }
    );
    assert.equal(missingRun.status, 404);
    const unauthorized = await request(
      base,
      `${endpoint}/requirements`,
      'POST',
      'wrong-action',
      {
        title: 'Denied',
        description: 'No record should be created.',
        priority: 'low',
        acceptanceCriteria: ['No data']
      }
    );
    assert.equal(unauthorized.status, 403);
    const listed = await request(
      base,
      `${endpoint}/requirements`,
      'GET',
      'qa-domain-read'
    );
    assert.deepEqual((await listed.json()).requirements, []);
  });

});

test('Stores explicit Postman request-to-case mappings and rejects mismatched results', async () => {
  const fingerprint = 'f'.repeat(64);
  const historyStore = {
    getExecution: async id => id === historyExecutionId
      ? {
        id,
        requestResults: [{ fingerprint }]
      }
      : null
  };
  await withApi(async base => {
    const root = '/api/qa/projects';
    const project = (await (await request(
      base,
      root,
      'POST',
      'qa-project-create',
      projectFields
    )).json()).project;
    const requirement = (await (await request(
      base,
      `${root}/${project.id}/requirements`,
      'POST',
      'qa-requirements-create',
      {
        title: 'Requisito de solicitud local',
        description: 'El servicio local responde correctamente a la solicitud.',
        priority: 'medium',
        acceptanceCriteria: ['La respuesta HTTP es válida.']
      }
    )).json()).record;
    const testCase = (await (await request(
      base,
      `${root}/${project.id}/cases`,
      'POST',
      'qa-cases-create',
      {
        title: 'Validar respuesta HTTP',
        preconditions: '',
        steps: ['Enviar GET al servicio local.'],
        expected: 'La respuesta cumple el criterio.',
        priority: 'medium',
        kind: 'positive',
        requirementIds: [requirement.id]
      }
    )).json()).record;
    const endpoint = `${root}/${project.id}/api-runs`;
    const incorrect = await request(
      base,
      endpoint,
      'POST',
      'qa-api-run-link',
      {
        historyExecutionId,
        testCaseIds: [testCase.id],
        requestMappings: [{
          requestIndex: 0,
          fingerprint: '0'.repeat(64),
          testCaseIds: [testCase.id]
        }]
      }
    );
    assert.equal(incorrect.status, 400);
    const linked = await request(
      base,
      endpoint,
      'POST',
      'qa-api-run-link',
      {
        historyExecutionId,
        testCaseIds: [testCase.id],
        requestMappings: [{
          requestIndex: 0,
          fingerprint,
          testCaseIds: [testCase.id]
        }]
      }
    );
    assert.equal(linked.status, 201);
    assert.equal((await linked.json()).link.requestMappings[0].fingerprint, fingerprint);
  }, { historyStore });
});

test('Persists authorized Postman automation, executes it and links evidence per request', async () => {
  let historyRecord;
  const historyStore = {
    async saveExecution(collectionName, result) {
      historyRecord = {
        ...result,
        id: historyExecutionId,
        collectionName,
        executedAt: '2025-01-02T03:04:05.000Z'
      };
      return historyRecord;
    },
    async getExecution(id) {
      return id === historyExecutionId ? historyRecord : null;
    }
  };
  const importedRunner = async (content, allowedUrls) => {
    const collection = validateImportedCollection(content, allowedUrls);
    const requestResults = collection.item.map(item => ({
      name: item.name,
      method: 'GET',
      fingerprint: 'f'.repeat(64),
      status: 'passed',
      statusCode: 200,
      durationMs: 12,
      assertions: [{ name: 'HTTP 2xx', status: 'passed' }],
      errors: []
    }));
    return {
      engine: 'postman-cli',
      status: 'passed',
      requests: requestResults.length,
      requestErrors: 0,
      assertions: requestResults.length,
      passed: requestResults.length,
      failed: 0,
      scriptErrors: 0,
      iterationErrors: 0,
      durationMs: 24,
      averageResponseMs: 12,
      successRate: 100,
      exitCode: 0,
      requestResults
    };
  };

  await withApi(async base => {
    const root = '/api/qa/projects';
    const project = (await (await request(
      base, root, 'POST', 'qa-project-create', projectFields
    )).json()).project;
    const otherProject = (await (await request(
      base, root, 'POST', 'qa-project-create', {
        ...projectFields,
        name: 'Proyecto independiente'
      }
    )).json()).project;
    const endpoint = `${root}/${project.id}`;
    const requirement = (await (await request(
      base, `${endpoint}/requirements`, 'POST', 'qa-requirements-create', {
        title: 'Servicio local disponible',
        description: 'El servicio devuelve su estado operativo.',
        priority: 'high',
        acceptanceCriteria: ['La respuesta HTTP es exitosa.']
      }
    )).json()).record;
    const testCase = (await (await request(
      base, `${endpoint}/cases`, 'POST', 'qa-cases-create', {
        title: 'Consultar estado del servicio local',
        preconditions: 'El backend local está disponible.',
        steps: ['Enviar GET al endpoint de salud.'],
        expected: 'El endpoint devuelve HTTP 2xx.',
        priority: 'high',
        kind: 'positive',
        requirementIds: [requirement.id]
      }
    )).json()).record;

    const invalid = await request(
      base,
      `${endpoint}/api-automations`,
      'POST',
      'qa-api-automation-create',
      {
        name: 'External target',
        requests: [{
          name: 'Outside',
          url: 'https://example.com/api',
          testCaseIds: [testCase.id]
        }]
      }
    );
    assert.equal(invalid.status, 400);

    const createdResponse = await request(
      base,
      `${endpoint}/api-automations`,
      'POST',
      'qa-api-automation-create',
      {
        name: 'Local health check',
        requests: [{
          name: 'Health',
          url: 'http://127.0.0.1:3001/api/health',
          testCaseIds: [testCase.id]
        }]
      }
    );
    assert.equal(createdResponse.status, 201);
    const automation = (await createdResponse.json()).automation;
    assert.equal(automation.requests[0].testCaseIds[0], testCase.id);
    assert.deepEqual(
      (await (await request(
        base,
        `${root}/${otherProject.id}/api-automations`,
        'GET',
        'qa-domain-read'
      )).json())['api-automations'],
      []
    );

    const executionResponse = await request(
      base,
      `${endpoint}/api-automations/${automation.id}/execute`,
      'POST',
      'qa-api-automation-execute'
    );
    assert.equal(executionResponse.status, 200);
    const execution = await executionResponse.json();
    assert.equal(execution.history.saved, true);
    assert.equal(execution.association.saved, true);
    assert.equal(execution.evidence.saved, true);
    assert.equal(execution.evidence.metadata.mediaType, 'image/png');
    assert.deepEqual(execution.association.link.requestMappings, [{
      requestIndex: 0,
      fingerprint: 'f'.repeat(64),
      testCaseIds: [testCase.id]
    }]);

    const apiRuns = await request(
      base, `${endpoint}/api-runs`, 'GET', 'qa-domain-read'
    );
    const links = (await apiRuns.json())['api-runs'];
    assert.equal(links.length, 1);
    assert.equal(links[0].historyExecutionId, historyExecutionId);
    assert.equal(links[0].testCaseIds[0], testCase.id);

    const reportResponse = await request(
      base,
      `${endpoint}/reports`,
      'POST',
      'qa-report-create',
      {
        title: 'Snapshot con evidencia PNG',
        createdBy: 'QA sintético',
        exclusions: [],
        conclusion: 'La evidencia generada se conserva dentro del snapshot.',
        recommendations: []
      }
    );
    assert.equal(reportResponse.status, 201);
    const report = (await reportResponse.json()).report;
    assert.equal(report.snapshot.evidences[0].id, execution.evidence.metadata.id);

    const docxResponse = await request(
      base,
      `${endpoint}/reports/${report.id}/export/docx`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(docxResponse.status, 200);
    const docx = Buffer.from(await docxResponse.arrayBuffer());
    const imageName = Buffer.from('word/media/evidence-0.png');
    const imageNameOffset = docx.indexOf(imageName);
    assert.notEqual(imageNameOffset, -1);
    assert.deepEqual([...docx.subarray(
      imageNameOffset + imageName.length,
      imageNameOffset + imageName.length + 8
    )], [137, 80, 78, 71, 13, 10, 26, 10]);

    const markdownPackageResponse = await request(
      base,
      `${endpoint}/reports/${report.id}/export/md-package`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(markdownPackageResponse.status, 200);
    const markdownPackage = Buffer.from(await markdownPackageResponse.arrayBuffer());
    assert.equal(markdownPackage.readUInt32LE(0), 0x04034b50);
    assert.equal(markdownPackage.includes(Buffer.from('README.md')), true);
    assert.equal(markdownPackage.includes(Buffer.from(execution.evidence.metadata.id)), true);
  }, {
    importedRunner,
    historyStore
  });
});

test('Creates an Ollama defect draft only for explicitly linked failed requests', async () => {
  const proposal = {
    title: 'El servicio devuelve HTTP 503',
    description: 'El resultado individual registró HTTP 503 y falló la assertion HTTP 2xx.',
    reproductionSteps: '1. Ejecutar el caso vinculado. 2. Consultar el resultado individual.',
    expectedResult: 'La respuesta debe ser HTTP 2xx.',
    observedResult: 'El reporte registró HTTP 503.',
    severity: 'medium',
    priority: 'medium',
    hypotheses: ['La indisponibilidad puede ser temporal; debe investigarse.']
  };
  let historyRecord;
  let ollamaFacts = '';
  const historyStore = {
    async saveExecution(collectionName, result) {
      historyRecord = {
        ...result,
        id: historyExecutionId,
        collectionName,
        executedAt: '2025-01-02T03:04:05.000Z'
      };
      return historyRecord;
    },
    async getExecution(id) {
      return id === historyExecutionId ? historyRecord : null;
    }
  };
  await withApi(async base => {
    const root = '/api/qa/projects';
    const project = (await (await request(
      base, root, 'POST', 'qa-project-create', projectFields
    )).json()).project;
    const endpoint = `${root}/${project.id}`;
    const requirement = (await (await request(
      base, `${endpoint}/requirements`, 'POST', 'qa-requirements-create', {
        title: 'Servicio responde correctamente',
        description: 'La respuesta debe ser exitosa.',
        priority: 'high',
        acceptanceCriteria: ['La solicitud debe devolver HTTP 2xx.']
      }
    )).json()).record;
    const testCase = (await (await request(
      base, `${endpoint}/cases`, 'POST', 'qa-cases-create', {
        title: 'Validar endpoint local',
        preconditions: 'El endpoint de prueba está disponible.',
        steps: ['Solicitar el endpoint.'],
        expected: 'La respuesta es HTTP 2xx.',
        priority: 'high',
        kind: 'positive',
        requirementIds: [requirement.id]
      }
    )).json()).record;
    const automation = (await (await request(
      base, `${endpoint}/api-automations`, 'POST', 'qa-api-automation-create', {
        name: 'Local failing check',
        requests: [{
          name: 'Failure',
          url: 'http://127.0.0.1:3001/api/health',
          testCaseIds: [testCase.id]
        }]
      }
    )).json()).automation;
    const executionResponse = await request(
      base,
      `${endpoint}/api-automations/${automation.id}/execute`,
      'POST',
      'qa-api-automation-execute'
    );
    assert.equal(executionResponse.status, 200);
    const execution = await executionResponse.json();
    const linkId = execution.association.link.id;

    const unauthorized = await fetch(
      `${base}${endpoint}/api-runs/${linkId}/defect-draft`,
      { method: 'POST' }
    );
    assert.equal(unauthorized.status, 403);
    const failedResult = await request(
      base,
      `${endpoint}/api-runs/${linkId}/defect-draft`,
      'POST',
      'qa-api-defect-draft',
      { requestIndex: 0 }
    );
    assert.equal(failedResult.status, 200);
    const response = await failedResult.json();
    assert.deepEqual(response.draft, proposal);
    assert.deepEqual(response.testCaseIds, [testCase.id]);
    assert.deepEqual(response.requirementIds, [requirement.id]);
    assert.deepEqual(response.evidence.map(item => item.mediaType), ['image/png']);
    assert.deepEqual(response.possibleDuplicates, []);
    assert.equal(ollamaFacts.includes('statusCode'), true);
    assert.equal(ollamaFacts.includes('full response'), false);
  }, {
    historyStore,
    importedRunner: async (content, allowedUrls) => {
      const { item } = validateImportedCollection(content, allowedUrls);
      return {
        engine: 'postman-cli',
        status: 'failed',
        requests: 1,
        requestErrors: 0,
        assertions: 1,
        passed: 0,
        failed: 1,
        scriptErrors: 0,
        iterationErrors: 0,
        durationMs: 42,
        averageResponseMs: 42,
        successRate: 0,
        exitCode: 1,
        requestResults: [{
          name: item[0].name,
          method: 'GET',
          fingerprint: 'f'.repeat(64),
          status: 'assertion-failed',
          statusCode: 503,
          durationMs: 42,
          assertions: [{ name: 'HTTP 2xx', status: 'failed' }],
          errors: []
        }]
      };
    },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      ollamaFacts = JSON.parse(options.body).messages[1].content;
      return Response.json({
        done: true,
        done_reason: 'stop',
        message: { content: JSON.stringify(proposal) }
      });
    }
  });
});

test('Stores evidence locally and creates versioned, reviewable report exports', async () => {
  await withApi(async base => {
    const root = '/api/qa/projects';
    const project = (await (await request(
      base,
      root,
      'POST',
      'qa-project-create',
      projectFields
    )).json()).project;
    const endpoint = `${root}/${project.id}`;
    const requirement = (await (await request(
      base,
      `${endpoint}/requirements`,
      'POST',
      'qa-requirements-create',
      {
        title: 'Booking availability',
        description: 'Only available time slots can be booked.',
        priority: 'high',
        acceptanceCriteria: ['A booked time slot cannot be booked again.']
      }
    )).json()).record;
    const testCase = (await (await request(
      base,
      `${endpoint}/cases`,
      'POST',
      'qa-cases-create',
      {
        title: 'Reject an already booked slot',
        preconditions: 'A time slot is already booked.',
        steps: ['Attempt to book the same slot.'],
        expected: 'The application rejects the duplicate.',
        priority: 'high',
        kind: 'negative',
        requirementIds: [requirement.id]
      }
    )).json()).record;
    const evidenceBytes = Buffer.alloc(24);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(evidenceBytes);
    evidenceBytes.write('IHDR', 12, 'ascii');
    evidenceBytes.writeUInt32BE(1, 16);
    evidenceBytes.writeUInt32BE(1, 20);
    const upload = await fetch(`${base}${endpoint}/evidences`, {
      method: 'POST',
      headers: {
        'X-TestPilot-Action': 'qa-evidence-create',
        'X-TestPilot-Evidence-Entity-Type': 'testCase',
        'X-TestPilot-Evidence-Entity-Id': testCase.id,
        'X-TestPilot-Evidence-Filename': encodeURIComponent('captura local.png'),
        'X-TestPilot-Evidence-Uploader': 'QA',
        'Content-Type': 'image/png'
      },
      body: evidenceBytes
    });
    assert.equal(upload.status, 201, await upload.clone().text());
    const evidence = (await upload.json()).evidence;
    assert.equal(evidence.fileName, 'captura local.png');
    const download = await request(
      base,
      `${endpoint}/evidences/${evidence.id}`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(download.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), evidenceBytes);

    const reportResponse = await request(
      base,
      `${endpoint}/reports`,
      'POST',
      'qa-report-create',
      {
        title: 'Ciclo 1 - Informe QA',
        createdBy: 'QA lead',
        exclusions: ['No se evaluó el ambiente de producción.'],
        conclusion: 'La aceptación requiere corregir el defecto reportado.'
      }
    );
    assert.equal(reportResponse.status, 201);
    const report = (await reportResponse.json()).report;
    assert.equal(report.version, 1);
    assert.equal(report.status, 'draft');
    assert.equal(report.snapshot.evidences.length, 1);
    assert.equal(report.snapshot.summary.manualSuccessRate, null);

    const csv = await request(
      base,
      `${endpoint}/reports/${report.id}/export/csv`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-disposition'), /\.csv/);
    assert.match(await csv.text(), /Aprobación humana/);
    const json = await request(
      base,
      `${endpoint}/reports/${report.id}/export/json`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(json.status, 200);
    assert.equal((await json.json()).version, 1);
    const docx = await request(
      base,
      `${endpoint}/reports/${report.id}/export/docx`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(docx.status, 200);
    assert.deepEqual(
      Buffer.from(await docx.arrayBuffer()).subarray(0, 4),
      Buffer.from([0x50, 0x4b, 0x03, 0x04])
    );
    const markdown = await request(
      base,
      `${endpoint}/reports/${report.id}/export/md`,
      'GET',
      'qa-documents-read'
    );
    assert.equal(markdown.status, 200);
    assert.match(markdown.headers.get('content-disposition'), /\.md/);
    const markdownBody = await markdown.text();
    assert.match(markdownBody, /Ciclo 1/);
    assert.match(markdownBody, /Informe QA/);

    const prematureReview = await request(
      base,
      `${endpoint}/reports/${report.id}/review`,
      'POST',
      'qa-report-review',
      { reviewer: 'Director QA', decision: 'approve', comments: 'Reviewed' }
    );
    assert.equal(prematureReview.status, 409);
    const submitted = await request(
      base,
      `${endpoint}/reports/${report.id}/submit`,
      'POST',
      'qa-report-submit'
    );
    assert.equal((await submitted.json()).report.status, 'in-review');
    const approved = await request(
      base,
      `${endpoint}/reports/${report.id}/review`,
      'POST',
      'qa-report-review',
      {
        reviewer: 'Director QA',
        decision: 'approve',
        comments: 'Criterios revisados.'
      }
    );
    assert.equal((await approved.json()).report.status, 'approved');

    const nextVersion = await request(
      base,
      `${endpoint}/reports`,
      'POST',
      'qa-report-create',
      {
        title: 'Ciclo 1 - Informe QA',
        createdBy: 'QA lead',
        exclusions: [],
        conclusion: 'Se generó una nueva revisión.'
      }
    );
    assert.equal((await nextVersion.json()).report.version, 2);
  });
});
