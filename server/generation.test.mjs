import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { createApi } from './index.mjs';
import { generateTestPlan } from '../src/generation.mjs';

const requirement =
  'El paciente reserva una cita con nombre y WhatsApp en un horario disponible.';
const fixture = {
  cases: [{
    title: 'Reservar un horario disponible',
    kind: 'Positivo',
    priority: 'Alta',
    steps: '1. Elegir horario disponible.\n2. Ingresar datos ficticios.\n3. Confirmar.',
    expected: 'Se confirma una sola cita.'
  }],
  clarifications: ['¿Qué formato de WhatsApp se admite?'],
  assumptions: []
};

function ollamaResponse(plan = fixture) {
  return Response.json({
    done: true,
    done_reason: 'stop',
    message: { content: JSON.stringify(plan) }
  });
}

async function withServer(options, run) {
  const server = createApi(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function post(base, body = { requirements: requirement }, headers = {}) {
  return fetch(`${base}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

test('Envía requisitos únicamente a Ollama local y valida el plan', async () => {
  let calls = 0;
  await withServer({
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, undefined);
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'qwen3:4b');
      assert.equal(body.stream, false);
      assert.equal(body.options.num_ctx, 4096);
      assert.equal(JSON.parse(body.messages[1].content).requirements, requirement);
      return ollamaResponse();
    }
  }, async base => {
    const response = await post(base);
    assert.equal(response.status, 200);
    const plan = await response.json();
    assert.equal(plan.cases[0].status, 'pending');
    assert.equal(plan.cases[0].id, 'TC-001');
    assert.equal(plan.clarifications[0], fixture.clarifications[0]);
    assert.equal(plan.provider, 'ollama');
    assert.equal(calls, 1);
  });
});

test('Rechaza entradas inválidas, origen externo y métodos incorrectos', async () => {
  let calls = 0;
  await withServer({
    fetchImpl: async () => {
      calls++;
      return ollamaResponse();
    }
  }, async base => {
    for (const body of [
      {},
      { requirements: 3 },
      { requirements: 'corto' },
      { requirements: 'x'.repeat(10001) },
      'no-json'
    ]) {
      assert.equal((await post(base, body)).status, 400);
    }
    assert.equal((await post(base, { requirements: 'x'.repeat(49000) })).status, 413);
    assert.equal((await post(base, undefined, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post(base, undefined, { Origin: 'https://otro-sitio.example' })).status, 403);
    const hostStatus = await new Promise((resolve, reject) => {
      const request = httpRequest(`${base}/api/health`, {
        headers: { Host: 'host-externo.example' }
      }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    });
    assert.equal(hostStatus, 403);
    assert.equal((await fetch(`${base}/api/generate`)).status, 405);
    assert.equal(calls, 0);
  });
});

test('No expone errores privados ni detalles de Ollama', async () => {
  await withServer({
    fetchImpl: async () => new Response('private-local-model-details', { status: 500 })
  }, async base => {
    const response = await post(base);
    assert.equal(response.status, 502);
    assert.ok(!(await response.text()).includes('private-local-model-details'));
  });
});

test('No acepta planes inválidos ni respuestas incompletas como éxito', async () => {
  const values = [
    { done: false, done_reason: 'length', message: { content: '{}' } },
    { done: true, done_reason: 'stop', message: { content: 'not-json' } }
  ];
  for (const value of values) {
    await withServer({
      fetchImpl: async () => Response.json(value)
    }, async base => assert.equal((await post(base)).status, 502));
  }
  for (const plan of [
    { ...fixture, cases: [] },
    { ...fixture, cases: [{ ...fixture.cases[0], kind: 'unknown' }] },
    { ...fixture, clarifications: [3] }
  ]) {
    await withServer({
      fetchImpl: async () => ollamaResponse(plan)
    }, async base => assert.equal((await post(base)).status, 502));
  }
});

test('Tiempo de espera cancela la petición sin reintentos', async () => {
  let calls = 0;
  await withServer({
    timeoutMs: 10,
    fetchImpl: async (_url, { signal }) => {
      calls++;
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      );
    }
  }, async base => {
    assert.equal((await post(base)).status, 504);
    assert.equal(calls, 1);
  });
});

test('Límite local cuenta intentos fallidos y se libera tras la ventana', async () => {
  let time = 0;
  let calls = 0;
  await withServer({
    hourlyLimit: 1,
    now: () => time,
    fetchImpl: async () => {
      calls++;
      return new Response('unavailable', { status: 500 });
    }
  }, async base => {
    assert.equal((await post(base)).status, 502);
    assert.equal((await post(base)).status, 429);
    assert.equal(calls, 1);
    time = 3600001;
    assert.equal((await post(base)).status, 502);
    assert.equal(calls, 2);
  });
});

test('Solo una generación local puede estar activa por servidor', async () => {
  let release;
  let started;
  const begin = new Promise(resolve => { started = resolve; });
  await withServer({
    fetchImpl: async () => {
      started();
      await new Promise(resolve => { release = resolve; });
      return ollamaResponse();
    }
  }, async base => {
    const first = post(base);
    await begin;
    try {
      assert.equal((await post(base)).status, 429);
    } finally {
      release();
    }
    assert.equal((await first).status, 200);
  });
});

test('Cliente: errores y red no se convierten en casos ficticios ni reintentos', async () => {
  let calls = 0;
  await assert.rejects(() => generateTestPlan(requirement, {
    fetchImpl: async () => {
      calls++;
      return Response.json({ error: 'modelo local no disponible' }, { status: 502 });
    }
  }), /modelo local no disponible/);
  assert.equal(calls, 1);
  await assert.rejects(() => generateTestPlan(requirement, {
    fetchImpl: async () => { throw new TypeError('fetch failed'); }
  }), /terminal/);
  await assert.rejects(() => generateTestPlan(requirement, {
    fetchImpl: async () => Response.json({ cases: [] })
  }), /no es válido/);
});

test('Cliente: valida el contrato y no envía credenciales al navegador', async () => {
  const result = {
    ...fixture,
    model: 'qwen3:4b',
    provider: 'ollama',
    cases: fixture.cases.map((item, index) => ({
      ...item,
      id: `TC-${index + 1}`,
      status: 'pending'
    }))
  };
  const plan = await generateTestPlan(requirement, {
    fetchImpl: async (url, options) => {
      assert.equal(url, '/api/generate');
      assert.equal(JSON.parse(options.body).requirements, requirement);
      assert.ok(!options.headers.Authorization);
      return Response.json(result);
    }
  });
  assert.deepEqual(plan, result);
});
