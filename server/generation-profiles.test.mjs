import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApi } from './index.mjs';
import { generateOllamaPlan } from './ollama.mjs';
import { generateTestPlan } from '../src/generation.mjs';
import { generationProfiles, resolveProfileChoice } from '../shared/generation-profiles.mjs';

test('sin preferencia válida se selecciona Exhaustivo y se respetan las elecciones guardadas', () => {
  for (const saved of [null, undefined, '', 'unknown', '__proto__', {}]) {
    assert.equal(resolveProfileChoice(saved), 'exhaustive');
  }
  for (const saved of ['configured', 'balanced', 'fast', 'exhaustive']) {
    assert.equal(resolveProfileChoice(saved), saved);
  }
});

const requirements = [
  '- El usuario consulta el documento de ventas.',
  '- El usuario consulta el listado de compras.',
  '- El usuario revisa el inventario disponible.'
].join('\n');
const ids = ['CRIT-001', 'CRIT-002', 'CRIT-003'];
const catalog = generationProfiles.map(({ model: name }) => ({ name }));

function sample(id) {
  return {
    title: 'Consulta de registro ' + id, priority: 'Media', kind: 'Positivo',
    steps: 'Consultar el registro ' + id, expected: 'Se muestra el registro solicitado.',
    criterionIds: [id]
  };
}

function mockOllama(answer, reportedModel) {
  return async (url, options) => {
    if (url.endsWith('/api/tags')) return Response.json({ models: catalog });
    const request = JSON.parse(options.body);
    const { criteria } = JSON.parse(request.messages[1].content);
    const cases = answer(criteria.map(c => c.id), request.model);
    return Response.json({
      model: reportedModel ?? request.model, done: true, done_reason: 'stop',
      message: { content: JSON.stringify({
        cases, assumptions: [], clarifications: cases.length ? [] : ['¿Qué condición falta?']
      }) }
    });
  };
}

for (const [profile, expectedModel, recovery] of [
  ['fast', 'nemotron-3-nano:4b', []],
  ['balanced', 'qwen3:4b', [ids.slice(1)]],
  ['exhaustive', 'qwen3:4b', [[ids[1]], [ids[2]]]]
]) {
  test(profile + ' elige el modelo y recupera únicamente las omisiones previstas', async () => {
    const calls = [];
    const plan = await generateOllamaPlan({
      requirements, profile, model: 'manual:1b',
      fetchImpl: mockOllama((batch, model) => {
        calls.push({ batch, model });
        return calls.length === 1 ? [sample(ids[0])] : batch.map(sample);
      })
    });
    assert.deepEqual(calls, [ids, ...recovery].map(batch => ({ batch, model: expectedModel })));
    assert.equal(plan.profile, profile);
    assert.equal(plan.model, expectedModel);
    assert.equal(plan.coverage.reviewStatus, 'pending_qa_review');
    assert.equal(plan.coverage.coveredCriteria, recovery.length ? 3 : 1);
    assert.equal(plan.metrics.recoveryBatchCount, recovery.length);
    assert.deepEqual(plan.coverage.uncoveredCriteria.map(c => c.id), recovery.length ? [] : ids.slice(1));
  });
}

const transfer = 'traslado de 16 carpetas desde la oficina de recepción al depósito central';
const transferResult = 'se rechaza la operación sin modificar las existencias de la oficina de origen, aunque todas las carpetas tengan la identificación correcta.';
const transferRule = 'Al recibir una petición de ' + transfer + ' ' + transferResult;

test('una recuperación conserva la recepción de la petición, la ruta y el inventario original', async () => {
  let calls = 0;
  const plan = await generateOllamaPlan({
    requirements: 'Archivo de expedientes:\n- ' + transferRule,
    profile: 'exhaustive',
    fetchImpl: mockOllama(criterionIds => [{
      title: 'Rechazo de traslado de 16 carpetas', priority: 'Media', criterionIds,
      action: ++calls === 1 ? 'Rechazar 16 carpetas desde la oficina de recepción al depósito central'
        : 'Intentar ' + transfer
    }])
  });
  assert.equal(calls, 2);
  assert.equal(plan.metrics.rejectedCaseCount, 1);
  assert.equal(plan.coverage.criteria[0].text, 'Archivo de expedientes: ' + transferRule);
  assert.deepEqual(plan.coverage.criteria[0].caseIds, ['TC-001']);
  assert.equal(plan.coverage.reviewStatus, 'pending_qa_review');
  assert.equal(plan.cases[0].steps, '1. Enviar una petición de ' + transfer + ' y comprobar que el sistema la recibe.');
  assert.equal(plan.cases[0].expected, 'S' + transferResult.slice(1));
  assert.equal(plan.cases[0].kind, 'Negativo');
  assert.equal(plan.cases[0].status, 'pending');
  assert.deepEqual(plan.clarifications, []);
});

test('reconoce otras solicitudes con el objeto completo en cualquier perfil', async () => {
  for (const { id: profile } of generationProfiles) {
    const plan = await generateOllamaPlan({
      requirements: 'Al recibir una solicitud de devolución de 4 libros se rechaza la devolución sin modificar el inventario.',
      profile, fetchImpl: mockOllama(criterionIds => [{
        title: 'Devolución de libros', priority: 'Media', criterionIds, action: 'Solicitar la devolución de 4 libros.'
      }])
    });
    assert.match(plan.cases[0].steps, /Enviar una solicitud de devolución de 4 libros y comprobar que el sistema la recibe/);
    assert.match(plan.cases[0].expected, /sin modificar el inventario/);
  }
});

test('una petición incompleta o contradictoria sigue sin cobertura', async () => {
  for (const action of [
    'Rechazar ' + transfer, 'Intentar traslado de 16 carpetas',
    'Intentar ' + transfer.replace('16', '15'),
    'Intentar ' + transfer.replace('traslado', 'eliminación'),
    'Intentar ' + transfer.replace('central', 'alternativo'),
    'Intentar ' + transfer + ' como administrador'
  ]) {
    const plan = await generateOllamaPlan({
      requirements: transferRule, profile: 'exhaustive',
      fetchImpl: mockOllama(criterionIds => [{
        title: 'Traslado de carpetas', priority: 'Alta', action, criterionIds
      }])
    });
    assert.equal(plan.cases.length, 0, action);
    assert.equal(plan.coverage.coveredCriteria, 0);
    assert.deepEqual(plan.coverage.declaredCriterionIds, ['CRIT-001']);
    assert.deepEqual(plan.coverage.uncoveredCriteria.map(c => c.text), [transferRule]);
  }
});

test('Exhaustivo recupera una vez aunque la primera tanda esté vacía', async () => {
  const calls = [];
  const plan = await generateOllamaPlan({
    requirements, profile: 'exhaustive',
    fetchImpl: mockOllama(batch => { calls.push(batch); return []; })
  });
  assert.deepEqual(calls, [ids, ...ids.map(id => [id])]);
  assert.equal(plan.coverage.coveredCriteria, 0);
});

test('Exhaustivo conserva las preguntas de reglas pendientes sin reintentar', async () => {
  let count = 0;
  const plan = await generateOllamaPlan({
    requirements: 'Todavía no se han definido los criterios de archivo.',
    profile: 'exhaustive', fetchImpl: mockOllama(() => { count++; return []; })
  });
  assert.equal(count, 1);
  assert.equal(plan.cases.length, 0);
  assert.ok(plan.clarifications.length);
});

test('la recuperación retira solo el aviso resuelto y conserva los descartes', async () => {
  let attempts = 0;
  const result = await generateOllamaPlan({
    requirements: 'Se rechaza la compra de 12 entradas sin descontar existencias.',
    profile: 'exhaustive',
    fetchImpl: mockOllama(criterionIds => [{
      title: 'Compra rechazada', priority: 'Alta', criterionIds,
      action: ++attempts === 1 ? 'Rechazar compra de 12 entradas' : 'Intentar comprar 12 entradas'
    }])
  });
  assert.equal(attempts, 2);
  assert.equal(result.metrics.rejectedCaseCount, 1);
  assert.equal(result.coverage.coveredCriteria, 1);
  assert.deepEqual(result.clarifications, []);
});

test('el resultado conserva tanto el rechazo como el estado anterior', async () => {
  const plan = await generateOllamaPlan({
    requirements: 'Al dejar la referencia en blanco se rechaza el cambio y se conserva el valor anterior.',
    profile: 'balanced', fetchImpl: mockOllama(criterionIds => [{
      title: 'Referencia vacía', priority: 'Alta', action: 'Dejar la referencia en blanco', criterionIds
    }])
  });
  assert.equal(plan.cases[0].expected, 'Se rechaza el cambio y se conserva el valor anterior.');
  assert.equal(plan.cases[0].kind, 'Negativo');
});

test('sin perfil se mantiene el modelo configurado sin consultar el catálogo', async () => {
  const chat = mockOllama(batch => batch.map(sample));
  const calls = [];
  const plan = await generateOllamaPlan({
    requirements, model: 'manual:1b',
    fetchImpl: (url, options) => { calls.push(url); return chat(url, options); }
  });
  assert.equal(plan.model, 'manual:1b');
  assert.equal(plan.profile, undefined);
  assert.ok(calls.every(url => url.endsWith('/api/chat')));
});

test('rechaza perfiles arbitrarios y cancelaciones antes de contactar con Ollama', async () => {
  let contacted = false;
  const options = { requirements, fetchImpl: async () => { contacted = true; } };
  for (const profile of ['__proto__', 'manual:1b', null, {}, 1]) {
    await assert.rejects(generateOllamaPlan({ ...options, profile }), { status: 400 });
    await assert.rejects(generateTestPlan(requirements, { ...options, profile }), /desconocido/);
  }
  await assert.rejects(generateOllamaPlan({
    ...options, profile: 'fast', signal: AbortSignal.abort()
  }), /cancelada/);
  assert.equal(contacted, false);
});

test('no se sustituye el modelo cuando falta, no responde o cambia', async () => {
  const options = { requirements, profile: 'fast' };
  await assert.rejects(generateOllamaPlan({
    ...options, fetchImpl: async () => Response.json({ models: [{ name: 'manual:1b' }] })
  }), { status: 409 });
  await assert.rejects(generateOllamaPlan({
    ...options, fetchImpl: async () => { throw new Error('offline'); }
  }), { status: 503 });
  await assert.rejects(generateOllamaPlan({
    ...options, fetchImpl: mockOllama(batch => batch.map(sample), 'manual:1b')
  }), { status: 502 });
});

test('el cliente comprueba el perfil y el modelo en el resultado', async () => {
  const plan = await generateOllamaPlan({
    requirements, profile: 'fast', fetchImpl: mockOllama(batch => batch.map(sample))
  });
  for (const change of [{ profile: 'balanced' }, { model: 'manual:1b' }]) {
    await assert.rejects(generateTestPlan(requirements, {
      profile: 'fast', fetchImpl: async () => Response.json({ ...plan, ...change })
    }), /plan anterior se conserva/);
  }
});

test('cliente, API y progreso conservan el perfil y el límite de 10 000 caracteres', async t => {
  let saves = 0;
  const server = createApi({
    aiConfigStore: {
      load: async () => ({ provider: 'ollama', model: 'manual:1b' }),
      save: async () => { saves++; }
    },
    fetchImpl: mockOllama(batch => batch.map(sample))
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const fetchImpl = (path, options) => fetch(base + path, options);
  const post = body => fetchImpl('/api/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const long = Array.from({ length: 10 }, (_, i) =>
    ('- Consultar el catálogo ' + i + ' ' + 'del almacén '.repeat(90)).slice(0, 999)
  ).join('\n') + '.';
  assert.equal(long.length, 10000);
  assert.equal((await post({ requirements: long + 'x', profile: 'fast' })).status, 400);
  assert.equal((await post({ requirements, profile: 'other' })).status, 400);
  const progress = [];
  const plan = await generateTestPlan(long, {
    profile: 'balanced', fetchImpl, onProgress: event => progress.push(event)
  });
  assert.equal(plan.profile, 'balanced');
  assert.equal(plan.model, 'qwen3:4b');
  assert.equal(plan.coverage.totalCriteria, 10);
  assert.equal(plan.coverage.coveredCriteria, 10);
  assert.ok(progress.length > 1);
  assert.equal(saves, 0);
});

test('Exhaustivo conserva las precondiciones explícitas en acciones sin actor ni sesión', async () => {
  const requirements = 'Documentos:\n- Con sesión activa, otra persona no puede descargar el informe privado.';
  const plan = await generateOllamaPlan({
    requirements, profile: 'exhaustive',
    fetchImpl: mockOllama(criterionIds => [{
      title: 'Acceso al informe', priority: 'Alta', action: 'Intentar descargar el informe privado', criterionIds
    }])
  });
  assert.equal(plan.coverage.criteria[0].text, 'Documentos: Con sesión activa, otra persona no puede descargar el informe privado.');
  assert.equal(plan.cases.length, 1);
  assert.match(plan.cases[0].steps, /Con sesión activa, como otra persona, Intentar descargar/);
  assert.equal(plan.cases[0].kind, 'Negativo');
  assert.equal(plan.coverage.reviewStatus, 'pending_qa_review');
});

test('Exhaustivo no corrige por su cuenta una acción incompatible o un título contradictorio', async () => {
  for (const [title, action] of [
    ['Acceso', 'Intentar descargar el informe como otra persona con sesión vencida'],
    ['Acceso', 'Intentar descargar el informe como propietario con sesión activa'],
    ['Acceso', 'Intentar eliminar el informe privado'],
    ['Descarga como propietario', 'Intentar descargar el informe privado'],
    ['Descarga con sesión vencida', 'Intentar descargar el informe privado']
  ]) {
    const plan = await generateOllamaPlan({
      requirements: 'Con sesión activa, otra persona no puede descargar el informe privado.',
      profile: 'exhaustive',
      fetchImpl: mockOllama(criterionIds => [{ title, priority: 'Alta', action, criterionIds }])
    });
    assert.equal(plan.cases.length, 0);
    assert.equal(plan.coverage.coveredCriteria, 0);
    assert.equal(plan.metrics.rejectedCaseCount, 2);
    assert.ok(plan.clarifications.some(message => message.includes('CRIT-001')));
  }
});
