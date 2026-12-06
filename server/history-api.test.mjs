import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from './index.mjs';
import { PostmanHistoryStore } from './postman/history-store.mjs';

const HEALTH_URL = 'http://127.0.0.1:3001/api/health';
const COLLECTION = {
  info: {
    name: 'Local QA Collection',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
  },
  item: [{
    name: 'Health check',
    request: {
      method: 'GET',
      url: HEALTH_URL
    }
  }]
};
const RESULT = {
  status: 'passed',
  requests: 1,
  requestErrors: 0,
  assertions: 1,
  passed: 1,
  failed: 0,
  scriptErrors: 0,
  iterationErrors: 0,
  durationMs: 120,
  averageResponseMs: 20,
  successRate: 100,
  exitCode: 0,
  engine: 'postman-cli',
  requestResults: [{
    name: 'Health check',
    method: 'GET',
    fingerprint: 'b'.repeat(64),
    status: 'passed',
    statusCode: 200,
    durationMs: 20,
    assertions: [{ name: 'HTTP 2xx', status: 'passed' }],
    errors: []
  }]
};
const ANALYSIS = {
  incidentSummary: 'No se observaron fallos en el reporte.',
  possibleRootCauses: [],
  diagnosticRecommendations: ['Revisar el contrato del endpoint.'],
  correctiveActions: ['No se requiere acción automática.'],
  additionalTests: [],
  limitations: ['Una sola ejecución no confirma una tendencia.']
};

async function setup(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-history-api-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const historyStore = new PostmanHistoryStore({
    filePath: join(directory, 'history.json')
  });
  let prompt;
  const server = createApi({
    postmanAllowedUrls: [HEALTH_URL],
    importedRunner: async () => RESULT,
    historyStore,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      assert.equal(options.redirect, 'error');
      prompt = JSON.parse(options.body);
      return Response.json({
        done: true,
        done_reason: 'stop',
        message: { content: JSON.stringify(ANALYSIS) }
      });
    },
    ...overrides
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    'X-TestPilot-Action': 'postman-history-read',
    Origin: 'http://localhost:5175'
  };
  return {
    base,
    headers,
    getPrompt: () => prompt
  };
}

test('guarda ejecuciones y ofrece listado, detalle y eliminación autorizados', async t => {
  const api = await setup(t);
  const executed = await fetch(`${api.base}/api/postman/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TestPilot-Action': 'postman-execute'
    },
    body: JSON.stringify(COLLECTION)
  });
  const execution = await executed.json();
  assert.equal(executed.status, 200);
  assert.equal(execution.history.saved, true);

  const listResponse = await fetch(
    `${api.base}/api/postman/history?collection=Local`,
    { headers: api.headers }
  );
  const page = await listResponse.json();
  assert.equal(listResponse.status, 200);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].collectionName, 'Local QA Collection');
  assert.equal('requestResults' in page.items[0], false);

  const detailResponse = await fetch(
    `${api.base}/api/postman/history/${execution.history.id}`,
    { headers: api.headers }
  );
  assert.equal((await detailResponse.json()).requestResults.length, 1);

  const unauthorizedDelete = await fetch(
    `${api.base}/api/postman/history/${execution.history.id}`,
    {
      method: 'DELETE',
      headers: api.headers
    }
  );
  assert.equal(unauthorizedDelete.status, 403);

  const deleted = await fetch(
    `${api.base}/api/postman/history/${execution.history.id}`,
    {
      method: 'DELETE',
      headers: {
        ...api.headers,
        'X-TestPilot-Action': 'postman-history-delete'
      }
    }
  );
  assert.equal(deleted.status, 200);
  assert.equal((await deleted.json()).deleted, true);
});

test('expone el análisis solo por acción explícita y conserva hechos del reporte', async t => {
  const api = await setup(t);
  const executed = await fetch(`${api.base}/api/postman/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TestPilot-Action': 'postman-execute'
    },
    body: JSON.stringify(COLLECTION)
  });
  const { history } = await executed.json();
  const response = await fetch(
    `${api.base}/api/postman/history/${history.id}/analyze`,
    {
      method: 'POST',
      headers: {
        'X-TestPilot-Action': 'postman-history-analyze',
        Origin: 'http://localhost:5175'
      }
    }
  );
  const report = await response.json();
  assert.equal(response.status, 200);
  assert.equal(report.analysis.incidentSummary, ANALYSIS.incidentSummary);
  assert.ok(report.confirmedFacts.some(fact => fact.includes('Solicitudes ejecutadas: 1')));
  assert.equal(api.getPrompt().messages[0].role, 'system');
});

test('un fallo del historial no oculta ni cambia el resultado de Postman', async t => {
  const api = await setup(t, {
    historyStore: {
      saveExecution: async () => {
        throw new Error('disk unavailable');
      }
    }
  });
  const response = await fetch(`${api.base}/api/postman/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TestPilot-Action': 'postman-execute'
    },
    body: JSON.stringify(COLLECTION)
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, RESULT.status);
  assert.equal(body.exitCode, RESULT.exitCode);
  assert.equal(body.history.saved, false);
  assert.match(body.history.message, /no se pudo guardar/);
});

test('rechaza acceso al historial sin encabezado de acción', async t => {
  const api = await setup(t);
  const response = await fetch(`${api.base}/api/postman/history`);
  assert.equal(response.status, 403);
});
