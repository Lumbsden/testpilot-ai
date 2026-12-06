import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  QaDomainStore,
  QaDomainStoreError
} from './qa-domain-store.mjs';

const projectId = 'c0c6a9c5-86aa-4ac7-a2af-89eb49225ca1';
const otherProjectId = '9253e44d-1f0c-491c-8e9b-0f47e6371c42';

async function withStore(run, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-qa-domain-'));
  try {
    await run(join(directory, 'qa-workspace.json'), directory, options);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function createRequirement(store, ownerId = projectId) {
  return store.createRequirement(ownerId, {
    title: 'Reservar un horario',
    description: 'Un paciente puede reservar una cita disponible.',
    priority: 'high',
    acceptanceCriteria: [
      'No se permite reservar un horario ocupado.',
      'La reserva muestra una confirmación.'
    ]
  });
}

function createCase(store, requirementId, ownerId = projectId) {
  return store.createTestCase(ownerId, {
    title: 'Reserva un horario disponible',
    preconditions: 'Existe un horario disponible.',
    steps: ['Seleccionar médico y horario.', 'Confirmar la reserva.'],
    expected: 'La cita queda reservada una sola vez.',
    priority: 'high',
    kind: 'positive',
    requirementIds: [requirementId]
  });
}

test('Persists requirements, criteria, cases, retesting, defects and run links', async () => {
  await withStore(async filePath => {
    const store = new QaDomainStore({ filePath });
    const requirement = await createRequirement(store);
    const testCase = await createCase(store, requirement.id);
    assert.equal(requirement.key, 'REQ-001');
    assert.equal(testCase.key, 'TC-001');

    const firstRun = await store.createManualExecution(projectId, testCase.id, {
      outcome: 'failed',
      actualResult: 'La confirmación no aparece.',
      notes: 'Reproducido en navegador local.',
      executedBy: 'QA',
      retestOfRunId: null
    });
    const retest = await store.createManualExecution(projectId, testCase.id, {
      outcome: 'passed',
      actualResult: 'La confirmación aparece.',
      notes: '',
      executedBy: 'QA',
      retestOfRunId: firstRun.id
    });
    const defect = await store.createDefect(projectId, {
      title: 'No se muestra la confirmación',
      description: 'La reserva finaliza sin mostrar el resultado esperado.',
      reproductionSteps: 'Confirmar una reserva y revisar la respuesta.',
      expectedResult: 'La respuesta incluye confirmación.',
      observedResult: 'La respuesta no incluye confirmación.',
      severity: 'high',
      priority: 'high',
      requirementIds: [requirement.id],
      testCaseIds: [testCase.id]
    });
    await store.updateDefect(projectId, defect.id, { status: 'retest' });
    const apiLink = await store.createApiRunLink(projectId, {
      historyExecutionId: '8f34bd72-979b-4d91-b103-08d5507e92c7',
      testCaseIds: [testCase.id],
      requestMappings: [{
        requestIndex: 0,
        fingerprint: 'a'.repeat(64),
        testCaseIds: [testCase.id]
      }]
    });

    const recovered = await new QaDomainStore({ filePath }).readProject(projectId);
    assert.equal(recovered.requirements[0].acceptanceCriteria.length, 2);
    assert.equal(recovered.testCases[0].requirementIds[0], requirement.id);
    assert.equal(recovered.manualExecutions.length, 2);
    assert.equal(
      recovered.manualExecutions.find(run => run.id === retest.id).retestOfRunId,
      firstRun.id
    );
    assert.equal(
      recovered.manualExecutions.find(run => run.id === retest.id).outcome,
      'passed'
    );
    assert.equal(recovered.defects[0].status, 'retest');
    assert.equal(recovered.defects[0].reproductionSteps, 'Confirmar una reserva y revisar la respuesta.');
    assert.equal(recovered.defects[0].expectedResult, 'La respuesta incluye confirmación.');
    assert.equal(recovered.defects[0].observedResult, 'La respuesta no incluye confirmación.');
    assert.equal(recovered.apiRunLinks[0].id, apiLink.id);
    assert.equal(recovered.apiRunLinks[0].requestMappings[0].requestIndex, 0);
    assert.deepEqual(await store.readProject(otherProjectId), {
      requirements: [],
      testCases: [],
      manualExecutions: [],
      defects: [],
      apiRunLinks: [],
      apiAutomations: []
    });
  });
});

test('Keeps legacy defects readable without migrating or dropping their description', async () => {
  await withStore(async filePath => {
    const legacy = {
      schemaVersion: 1,
      requirements: [],
      testCases: [],
      manualExecutions: [],
      defects: [{
        id: 'a1b289eb-0e19-47f9-b0a2-f975b44bd940',
        projectId,
        key: 'BUG-001',
        title: 'Defecto heredado',
        description: 'Descripción original conservada.',
        severity: 'medium',
        priority: 'medium',
        status: 'open',
        requirementIds: [],
        testCaseIds: [],
        createdAt: '2026-12-05T12:00:00.000Z',
        updatedAt: '2026-12-05T12:00:00.000Z'
      }],
      apiRunLinks: []
    };
    await writeFile(filePath, JSON.stringify(legacy));
    const recovered = await new QaDomainStore({ filePath }).readProject(projectId);
    assert.equal(recovered.defects[0].description, 'Descripción original conservada.');
    assert.equal('reproductionSteps' in recovered.defects[0], false);
  });
});

test('Rejects malformed data and prevents cross-project trace links', async () => {
  await withStore(async filePath => {
    const store = new QaDomainStore({ filePath });
    const requirement = await createRequirement(store);
    await assert.rejects(
      store.createTestCase(projectId, {
        title: 'Caso sin vínculo válido',
        preconditions: '',
        steps: ['Ejecutar'],
        expected: 'Pasa',
        priority: 'high',
        kind: 'positive',
        requirementIds: ['9253e44d-1f0c-491c-8e9b-0f47e6371c42']
      }),
      error => error instanceof QaDomainStoreError && error.status === 400
    );
    const testCase = await createCase(store, requirement.id);
    assert.equal(
      await store.createManualExecution(otherProjectId, testCase.id, {
        outcome: 'passed',
        actualResult: '',
        notes: '',
        executedBy: 'QA',
        retestOfRunId: null
      }),
      null
    );
    await assert.rejects(
      store.createManualExecution(projectId, testCase.id, {
        outcome: 'passed',
        actualResult: '',
        notes: '',
        executedBy: 'QA',
        retestOfRunId: '9253e44d-1f0c-491c-8e9b-0f47e6371c42'
      }),
      error => error instanceof QaDomainStoreError && error.status === 400
    );
    await assert.rejects(
      store.createRequirement(projectId, {
        title: 'Invalid priority',
        description: 'No debe persistir.',
        priority: 'urgent',
        acceptanceCriteria: ['Criterio']
      }),
      error => error instanceof QaDomainStoreError && error.status === 400
    );
    assert.equal((await store.readProject(projectId)).requirements.length, 1);
  });
});

test('Persists only local Postman automation configurations linked to same-project cases', async () => {
  await withStore(async filePath => {
    const store = new QaDomainStore({ filePath });
    const requirement = await createRequirement(store);
    const testCase = await createCase(store, requirement.id);
    const automation = await store.createApiAutomation(projectId, {
      name: 'Local booking smoke',
      requests: [{
        name: 'Booking health',
        url: 'http://127.0.0.1:3001/api/health',
        testCaseIds: [testCase.id]
      }]
    });
    assert.equal(automation.requests[0].testCaseIds[0], testCase.id);
    assert.equal((await store.getApiAutomation(projectId, automation.id)).id, automation.id);
    assert.equal((await store.listApiAutomations(projectId)).length, 1);
    assert.equal(await store.getApiAutomation(otherProjectId, automation.id), null);
    await assert.rejects(
      store.createApiAutomation(projectId, {
        name: 'External target',
        requests: [{
          name: 'Outside',
          url: 'https://example.com/api',
          testCaseIds: [testCase.id]
        }]
      }),
      error => error instanceof QaDomainStoreError && error.status === 400
    );
    await assert.rejects(
      store.createApiAutomation(projectId, {
        name: 'Cross-project case',
        requests: [{
          name: 'Invalid case',
          url: 'http://127.0.0.1:3001/api/health',
          testCaseIds: ['9253e44d-1f0c-491c-8e9b-0f47e6371c42']
        }]
      }),
      error => error instanceof QaDomainStoreError && error.status === 400
    );
  });
});

test('Serializes concurrent project writes and assigns unique keys', async () => {
  await withStore(async filePath => {
    const first = new QaDomainStore({ filePath });
    const second = new QaDomainStore({ filePath });
    const requirements = await Promise.all([
      createRequirement(first),
      createRequirement(second)
    ]);
    assert.deepEqual(
      requirements.map(item => item.key).sort(),
      ['REQ-001', 'REQ-002']
    );
    assert.equal((await first.readProject(projectId)).requirements.length, 2);
  });
});

test('Leaves corrupt data untouched and surfaces failed writes', async () => {
  await withStore(async (filePath, directory) => {
    const original = '{"schemaVersion":1,"requirements":[]}';
    await writeFile(filePath, original);
    const store = new QaDomainStore({ filePath });
    await assert.rejects(store.readProject(projectId), /no es compatible/);
    await assert.rejects(createRequirement(store), /no es compatible/);
    assert.equal(await readFile(filePath, 'utf8'), original);

    await rm(filePath);
    const failing = new QaDomainStore({
      filePath,
      renameFile: async () => { throw new Error('injected write failure'); }
    });
    await assert.rejects(createRequirement(failing), /No se pudo escribir/);
    assert.equal(await readFile(filePath).catch(error => error.code), 'ENOENT');
    assert.deepEqual(await (await import('node:fs/promises')).readdir(directory), []);
  });
});
