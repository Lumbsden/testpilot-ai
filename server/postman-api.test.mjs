
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from './index.mjs';

const URL = 'http://127.0.0.1:3001/api/health';

const SCHEMA =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

function fixture() {
  return {
    info: {
      name: 'TestPilot QA',
      schema: SCHEMA
    },
    item: [
      {
        name: 'Health Check',
        request: {
          method: 'GET',
          url: URL
        }
      }
    ]
  };
}

const report = {
  status: 'passed',
  requests: 1,
  requestErrors: 0,
  assertions: 1,
  passed: 1,
  failed: 0,
  scriptErrors: 0,
  iterationErrors: 0,
  durationMs: 100,
  averageResponseMs: 20,
  successRate: 100,
  exitCode: 0,
  engine: 'postman-cli',
  requestResults: []
};

async function setup(t, options = {}) {

  let executions = 0;

  const server = createApi({
    postmanAllowedUrls: [URL],
    historyStore: {
      saveExecution: async () => ({
        id: '00000000-0000-4000-8000-000000000001'
      })
    },

    importedRunner: async () => {
      executions++;
      return report;
    },

    demoRunner: async () => report,

    ...options
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));

  const base =
    `http://127.0.0.1:${server.address().port}`;

  async function request(
    action,
    body = fixture(),
    overrides = {}
  ) {

    return fetch(
      `${base}/api/postman/${action}`,
      {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json',
          'X-TestPilot-Action': `postman-${action}`
        },

        body: JSON.stringify(body),

        signal: AbortSignal.timeout(5000),

        ...overrides
      }
    );
  }

  return {
    request,
    base,
    executions: () => executions
  };
}

test('Importa sin ejecutar solicitudes', async t => {

  const api = await setup(t);

  const response = await api.request('import');

  assert.equal(response.status, 200);

  const data = await response.json();

  assert.equal(data.status, 'validated');
  assert.equal(data.name, 'TestPilot QA');
  assert.equal(data.requestCount, 1);
  assert.equal(data.requests[0].url, URL);
  assert.equal(api.executions(), 0);
});

test('acepta un origen Vite local en un puerto personalizado', async t => {
  const api = await setup(t);
  const importResponse = await api.request(
    'import',
    fixture(),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-TestPilot-Action': 'postman-import',
        Origin: 'http://localhost:5182'
      }
    }
  );
  const demoResponse = await fetch(
    `${api.base}/api/postman/run`,
    {
      method: 'POST',
      headers: {
        'X-TestPilot-Action': 'postman-demo',
        Origin: 'http://localhost:5182'
      }
    }
  );

  assert.equal(importResponse.status, 200);
  assert.equal(demoResponse.status, 200);
});

test('Ejecuta una coleccion autorizada', async t => {

  const api = await setup(t);

  const response = await api.request('execute');

  assert.equal(response.status, 200);

  assert.deepEqual(await response.json(), {
    ...report,
    history: {
      saved: true,
      id: '00000000-0000-4000-8000-000000000001'
    }
  });
  assert.equal(api.executions(), 1);
});

test('La demostracion utiliza el puerto y destinos configurados', async t => {
  const configuredUrl =
    'http://127.0.0.1:4312/api/health';
  let capturedCollection;
  let capturedAllowedUrls;
  const api = await setup(t, {
    apiPort: 4312,
    postmanAllowedUrls: [configuredUrl],
    demoRunner: async (content, allowedUrls) => {
      capturedCollection = JSON.parse(content);
      capturedAllowedUrls = allowedUrls;
      return report;
    }
  });
  const response = await fetch(
    `${api.base}/api/postman/run`,
    {
      method: 'POST',
      headers: {
        'X-TestPilot-Action': 'postman-demo'
      }
    }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ...report,
    history: {
      saved: true,
      id: '00000000-0000-4000-8000-000000000001'
    }
  });
  assert.equal(
    capturedCollection.item[0].request.url,
    configuredUrl
  );
  assert.deepEqual(capturedAllowedUrls, [configuredUrl]);
});

test('Rechaza destinos no autorizados', async t => {

  const api = await setup(t);

  const collection = fixture();

  collection.item[0].request.url =
    'http://127.0.0.1:9999/private';

  for (const action of ['import', 'execute']) {

    const response = await api.request(
      action,
      collection
    );

    assert.equal(response.status, 400);
  }

  assert.equal(api.executions(), 0);
});

test('Rechaza origen externo', async t => {

  const api = await setup(t);

  const response = await api.request(
    'execute',
    fixture(),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-TestPilot-Action': 'postman-execute',
        Origin: 'https://example.com'
      }
    }
  );

  assert.equal(response.status, 403);
  assert.equal(api.executions(), 0);
});

test('Rechaza solicitudes sin encabezado de accion', async t => {

  const api = await setup(t);

  const response = await api.request(
    'execute',
    fixture(),
    {
      headers: {
        'Content-Type': 'application/json'
      }
    }
  );

  assert.equal(response.status, 403);
  assert.equal(api.executions(), 0);
});

test('Rechaza colecciones demasiado grandes', async t => {

  const api = await setup(t);

  const response = await api.request(
    'import',
    fixture(),
    {
      body: 'x'.repeat(262145)
    }
  );

  assert.equal(response.status, 413);
  assert.equal(api.executions(), 0);
});

test('Rechaza formatos no compatibles', async t => {

  const api = await setup(t);

  const response = await api.request(
    'import',
    fixture(),
    {
      headers: {
        'Content-Type': 'text/plain',
        'X-TestPilot-Action': 'postman-import'
      }
    }
  );

  assert.equal(response.status, 415);
});

test('Rechaza metodos incorrectos', async t => {

  const api = await setup(t);

  const response = await api.request(
    'import',
    fixture(),
    {
      method: 'GET',
      body: undefined
    }
  );

  assert.equal(response.status, 405);
});

test('Controla ejecuciones concurrentes', async t => {

  let release;
  let started;

  const gate = new Promise(resolve => {
    release = resolve;
  });

  const entered = new Promise(resolve => {
    started = resolve;
  });

  const api = await setup(t, {
    importedRunner: async () => {
      started();
      await gate;
      return report;
    }
  });

  const first = api.request('execute');

  try {

    await Promise.race([
      entered,
      first.then(() => {
        throw new Error('El runner no fue iniciado.');
      })
    ]);

    const second = await api.request('execute');

    assert.equal(second.status, 429);

  } finally {
    release();
    await first;
  }

  const response = await first;

  assert.equal(response.status, 200);
});

test('Recupera el servicio despues de un error', async t => {

  let attempts = 0;

  const api = await setup(t, {

    importedRunner: async () => {

      attempts++;

      if (attempts === 1) {
        throw new Error('Internal CLI failure');
      }

      return report;
    }
  });

  const first = await api.request('execute');

  assert.equal(first.status, 502);

  const error = await first.json();

  assert.ok(
    !JSON.stringify(error).includes('Internal CLI failure')
  );

  const second = await api.request('execute');

  assert.equal(second.status, 200);
});
