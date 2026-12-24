import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from './index.mjs';
import { AiConfigStore } from './ai-config-store.mjs';

const requirement = 'El usuario confirma una reserva con datos validos y no puede duplicar el horario.';
const models = [
  {
    name: 'qwen3:4b',
    size: 2497293931,
    modified_at: '2026-12-05T00:00:49-05:00',
    details: { parameter_size: '4.0B' }
  },
  {
    name: 'nemotron-3-nano:4b',
    size: 2837597147,
    modified_at: '2026-12-06T23:59:50-05:00',
    details: { parameter_size: '4.0B' }
  },
  {
    name: 'local-compatible:8b',
    size: 4000000000,
    modified_at: '2026-12-06T00:00:00-05:00',
    details: { parameter_size: '8.0B' }
  }
];

const plan = {
  cases: [{
    title: 'Reserva unica',
    kind: 'Positivo',
    priority: 'Alta',
    steps: 'Confirmar la reserva con datos ficticios.',
    expected: 'La reserva se confirma una sola vez.',
    criterionIds: ['CRIT-001']
  }],
  clarifications: [],
  assumptions: []
};

async function withApi(run, { modelTags = models, holdChat = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-ai-models-'));
  const calls = [];
  const { promise: chatStarted, resolve: markStarted } = Promise.withResolvers();
  let releaseChat;
  const chatReleased = new Promise(resolve => { releaseChat = resolve; });
  const fetchImpl = async (url, options = {}) => {
    if (url === 'http://127.0.0.1:11434/api/tags') {
      return Response.json({ models: modelTags });
    }
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(options.body);
    calls.push(body);
    markStarted();
    if (holdChat) await chatReleased;
    return Response.json({
      done: true,
      done_reason: 'stop',
      prompt_eval_count: 100,
      eval_count: 40,
      message: { content: JSON.stringify(plan) }
    });
  };
  const aiConfigStore = new AiConfigStore({
    filePath: join(directory, 'ai-config.json')
  });
  const server = createApi({ fetchImpl, aiConfigStore });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`, { calls, aiConfigStore, releaseChat, chatStarted });
  } finally {
    releaseChat();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

const localHeaders = action => ({ 'x-testpilot-action': action });

test('Descubre modelos locales, persiste la selección y la reutiliza en generación', async () => {
  await withApi(async (base, { calls, aiConfigStore }) => {
    const catalog = await fetch(`${base}/api/ai/models`, { headers: localHeaders('qa-ai-models-read') });
    assert.equal(catalog.status, 200);
    const catalogBody = await catalog.json();
    assert.equal(catalogBody.models.length, 3);
    assert.equal(catalogBody.models[1].size, 2837597147);
    assert.equal(catalogBody.model, 'qwen3:4b');

    const update = await fetch(`${base}/api/ai/config`, {
      method: 'PATCH',
      headers: { ...localHeaders('qa-ai-config-update'), 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'ollama', model: 'nemotron-3-nano:4b' })
    });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).model, 'nemotron-3-nano:4b');
    assert.deepEqual(await aiConfigStore.load(), {
      provider: 'ollama',
      model: 'nemotron-3-nano:4b'
    });
    const persisted = JSON.parse(await readFile(aiConfigStore.filePath, 'utf8'));
    assert.equal(persisted.model, 'nemotron-3-nano:4b');

    const generation = await fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requirements: requirement })
    });
    assert.equal(generation.status, 200);
    assert.equal((await generation.json()).model, 'nemotron-3-nano:4b');
    assert.equal(calls.at(-1).model, 'nemotron-3-nano:4b');
  });
});

test('Rechaza modelos no instalados y conserva el modelo activo', async () => {
  await withApi(async base => {
    const response = await fetch(`${base}/api/ai/config`, {
      method: 'PATCH',
      headers: { ...localHeaders('qa-ai-config-update'), 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'missing-model:1b' })
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /no esta instalado/i);
    const health = await fetch(`${base}/api/health`);
    const healthBody = await health.json();
    assert.equal(healthBody.model, 'qwen3:4b');
  });
});

test('Bloquea cambios de modelo mientras Ollama esta generando', async () => {
  await withApi(async (base, { releaseChat, chatStarted }) => {
    const generationPromise = fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requirements: requirement })
    });
    // Ensure the lock is tested during generation even under heavy CPU load.
    await Promise.race([
      chatStarted,
      generationPromise.then(response => assert.fail('La generación terminó antes de llamar a Ollama: ' + response.status))
    ]);
    const update = await fetch(`${base}/api/ai/config`, {
      method: 'PATCH',
      headers: { ...localHeaders('qa-ai-config-update'), 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'nemotron-3-nano:4b' })
    });
    assert.equal(update.status, 409);
    releaseChat();
    assert.equal((await generationPromise).status, 200);
  }, { holdChat: true });
});
