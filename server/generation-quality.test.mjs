import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOllamaPlan } from './ollama.mjs';
import { planSchema, validateGeneratedPlan } from './ai.mjs';
import { expandActions, prepareGeneration, reviewBatch } from './generation-quality.mjs';

const id = 'CRIT-001';
const rule = 'Se rechaza la compra de 12 entradas sin descontar existencias.';
const rejection = 'Se rechaza la compra sin descontar existencias.';
const draft = (action, expected, extra = {}) => ({
  title: 'Comprobar operación', action, expected, kind: 'Negativo',
  priority: 'Alta', criterionIds: [id], ...extra
});
function evaluate(text, item) {
  const criteria = [{ id, text }];
  const value = { cases: [item], assumptions: [], clarifications: [] };
  expandActions(value, criteria);
  const plan = validateGeneratedPlan(value, { criterionIds: [id], sourceText: text });
  return reviewBatch(plan, criteria);
}
const mock = data => Response.json({
  done: true, done_reason: 'stop', message: { content: JSON.stringify(data) }
});

test('Distingue cobertura declarada de referencias sin una condición comprobable', async () => {
  const result = await generateOllamaPlan({
    requirements: 'El cliente puede consultar el catálogo.',
    fetchImpl: async () => mock({
      cases: [draft('Consultar el catálogo', 'El cliente puede consultarlo.', { kind: 'Positivo' })],
      assumptions: [], clarifications: []
    })
  });
  assert.deepEqual(result.coverage.unverifiedCriterionIds, [id]);
  assert.equal(result.coverage.reviewStatus, 'pending_qa_review');
  const permission = 'El cliente puede consultar el catálogo.';
  const capability = { kind: 'Positivo' };
  assert.equal(evaluate(permission, draft('Consultar el catálogo',
    'La comprobación 2-3 finaliza correctamente.', capability)).cases.length, 1);
  assert.equal(evaluate(permission, draft('Consultar el catálogo',
    'La comprobación 2-3 finaliza en 15 minutos.', capability)).cases.length, 0);
});

test('Recupera el actor del título solo cuando concuerda con el criterio y no hay otro actor', () => {
  const text = 'Con sesión activa otra persona no puede modificar el documento.';
  const item = { criterionIds: [id], title: 'Modificar como no propietario', priority: 'Alta' };
  const valid = evaluate(text, { ...item, action: 'No modificar el documento con sesión activa' });
  assert.match(valid.cases[0].steps, /otra persona, Intentar modificar/);
  assert.equal(evaluate(text, { ...item, action: 'Como propietario modificar el documento con sesión activa' }).cases.length, 0);
  assert.equal(evaluate(text, { ...item, title: 'Modificar', action: 'Modificar el documento con sesión activa' }).cases.length, 0);
});

test('La cantidad no es una longitud ni un identificador de paso', () => {
  for (const action of ['Comprar 12 caracteres', 'Comprar 13 entradas', '12. Comprar entradas', 'Comprar -12 entradas', 'Comprar 12.5 entradas']) {
    assert.equal(evaluate(rule, draft(action, rejection)).cases.length, 0, action);
  }
  assert.equal(evaluate(rule, draft('Comprar 12 entradas', rejection)).cases.length, 1);
});

test('La ausencia del valor excluye datos adjuntos y se conserva el estado anterior', () => {
  const text = 'Con el código vacío se rechaza la edición y se mantiene el valor anterior.';
  const result = 'Se rechaza el cambio y se conserva el código anterior.';
  const item = draft('Dejar el código vacío', result);
  assert.equal(evaluate(text, { ...item }).cases.length, 1);
  assert.equal(evaluate(text, { ...item, expected: 'Se rechaza la edición.' }).cases.length, 0);
  assert.equal(evaluate(text, {
    ...item, action: undefined, testData: [{ id: 'entrada', type: 'text', length: 1 }],
    steps: [{ instruction: 'Dejar el código vacío', testDataIds: ['entrada'] }]
  }).cases.length, 0);
});

test('Genera datos de longitud exacta solo con coincidencia de entrada y fuente', () => {
  const text = 'Se acepta un nombre de exactamente 17 caracteres.';
  const item = draft('Guardar el nombre de 17 caracteres', 'Se acepta el nombre.', { kind: 'Borde' });
  assert.equal(evaluate(text, { ...item }).cases[0].testData[0].value.length, 17);
  assert.equal(evaluate(text, { ...item, action: 'Guardar el nombre de 16 caracteres' }).cases.length, 0);
});

test('Descarta una regla inventada, una inversión de resultado y un efecto incompleto', () => {
  for (const result of [
    'Se acepta la compra sin descontar existencias.',
    'Se rechaza la compra.',
    'Se rechaza por falta de dinero sin descontar existencias.',
    'Se rechaza durante 10 minutos sin descontar existencias.',
    'Se rechaza por el máximo sin descontar existencias.'
  ]) {
    const plan = evaluate(rule, draft('Comprar 12 entradas', result));
    assert.equal(plan.rejectedCount, 1, result);
    assert.ok(plan.clarifications[0].includes(id));
  }
});

test('No intercambia sesión caducada, sesión activa o cierre manual', () => {
  const text = 'Con sesión expirada, el propietario no puede editar el recurso.';
  const result = 'Se rechaza la edición del recurso.';
  for (const action of ['Cerrar sesión como propietario y editar', 'Con sesión activa, el propietario edita', 'Otra persona con sesión expirada intenta editar']) {
    assert.equal(evaluate(text, draft(action, result)).cases.length, 0);
  }
  assert.equal(evaluate(text, draft('Como propietario con sesión caducada intentar editar', result)).cases.length, 1);
});

test('Una referencia múltiple no acredita criterios incompatibles', () => {
  const criteria = [{ id, text: rule }, { id: 'CRIT-002', text: 'Se confirma la compra de 4 entradas.' }];
  const item = { steps: 'Comprar 12 entradas', expected: rejection, kind: 'Negativo',
    criterionIds: criteria.map(c => c.id), testData: [] };
  const plan = reviewBatch({ cases: [item], assumptions: [], clarifications: [] }, criteria);
  assert.deepEqual(plan.claimedIds, [id, 'CRIT-002']);
  assert.deepEqual(plan.cases[0].criterionIds, [id]);
});

test('Conserva referencias y expone el rechazo aunque el modelo se declare cubierto', async () => {
  const result = await generateOllamaPlan({
    requirements: rule,
    fetchImpl: async (_url, { body }) => {
      const request = JSON.parse(body);
      assert.ok(request.format.properties.cases.items.properties.action);
      return mock({ cases: [draft('Comprar 15 entradas', rejection)], assumptions: [], clarifications: [] });
    }
  });
  assert.deepEqual(result.coverage.declaredCriterionIds, [id]);
  assert.equal(result.coverage.coveredCriteria, 0);
  assert.equal(result.coverage.reviewStatus, 'pending_qa_review');
  assert.equal(result.metrics.rejectedCaseCount, 1);
  assert.deepEqual(result.coverage.uncoveredCriteria, [{ id, text: rule }]);
});

test('Reglas pendientes solicitan preguntas y no convierten supuestos en casos', async () => {
  const plan = await generateOllamaPlan({
    requirements: 'Envíos nacionales con condiciones sin definir.',
    fetchImpl: async (_url, { body }) => {
      assert.equal(JSON.parse(body).format.properties.cases.maxItems, 0);
      return mock({ cases: [draft('Enviar', 'Se rechaza el envío.')], assumptions: ['Es de pago'], clarifications: [] });
    }
  });
  assert.equal(plan.cases.length, 0);
  assert.deepEqual(plan.assumptions, []);
  assert.ok(plan.clarifications.length);
});

test('No modifica el esquema global, ni simplifica límites o datos sensibles', () => {
  for (const text of ['Se acepta una contraseña de 10 caracteres.', 'Se acepta hasta un máximo de 25 artículos.']) {
    assert.equal(prepareGeneration(structuredClone(planSchema), [{ id, text }], 3), null);
  }
  assert.ok(planSchema.properties.cases.items.properties.testData);
  assert.throws(() => evaluate(rule, draft('Comprar 12 entradas en /api/orders', rejection)), { code: 'AI_UNSUPPORTED_DETAIL' });
});

test('El servidor conserva el efecto declarado y exige que el paso intente la operación', async () => {
  const text = 'Se rechaza el pedido de 23 artículos sin modificar el saldo.';
  const submitted = { title: 'Pedido superior', priority: 'Media', criterionIds: [id] };
  const result = await generateOllamaPlan({
    requirements: text,
    fetchImpl: async (_url, { body }) => {
      const { format } = JSON.parse(body);
      assert.equal(format.properties.cases.items.properties.expected, undefined);
      return mock({
        cases: [{ ...submitted, action: 'Intentar realizar un pedido de 23 artículos' }],
        assumptions: [], clarifications: ['CRIT-001', 'El pedido tiene un precio mínimo.']
      });
    }
  });
  assert.equal(result.cases[0].expected, text);
  assert.equal(result.cases[0].kind, 'Negativo');
  assert.equal(result.clarifications.length, 1);
  assert.match(result.clarifications[0], /^¿/);
  for (const action of [
    'Rechazar el pedido de 23 artículos',
    'Intentar el pedido de 23 artículos en sesión S001',
    'Intentar el pedido de 23 artículos por falta de saldo'
  ]) {
    assert.equal(evaluate(text, { ...submitted, action }).cases.length, 0);
  }
});

test('Recupera únicamente la referencia rechazada con el esquema compacto', async () => {
  let attempts = 0;
  const result = await generateOllamaPlan({
    requirements: '- Se confirma la compra de 2 entradas.\n- ' + rule,
    fetchImpl: async (_url, { body }) => {
      const payload = JSON.parse(JSON.parse(body).messages[1].content);
      const second = { title: 'Pedido inválido', criterionIds: ['CRIT-002'], priority: 'Alta' };
      attempts++;
      if (attempts === 1) return mock({
        cases: [
          { title: 'Pedido válido', criterionIds: [id], priority: 'Alta', action: 'Comprar 2 entradas' },
          { ...second, action: 'Rechazar la compra de 12 entradas' }
        ], assumptions: [], clarifications: []
      });
      assert.deepEqual(payload.criteria.map(c => c.id), ['CRIT-002']);
      assert.equal(payload.requestedCaseCount, 1);
      return mock({
        cases: [{ ...second, action: 'Intentar comprar 12 entradas' }],
        assumptions: [], clarifications: []
      });
    }
  });
  assert.equal(attempts, 2);
  assert.equal(result.metrics.rejectedCaseCount, 1);
  assert.equal(result.coverage.coveredCriteria, 2);
  assert.deepEqual(result.coverage.criteria[1].caseIds, ['TC-002']);
});
