import test from 'node:test';
import assert from 'node:assert/strict';
import { planSchema, validateGeneratedPlan } from './ai.mjs';
import { MAX_TEST_DATA_LENGTH, SYNTHETIC_DATA_CATALOG } from './qa-test-data.mjs';

const options = {
  criterionIds: ['CRIT-001']
};

function createPlan(steps) {
  return {
    cases: [{
      title: 'Validar datos sinteticos',
      kind: 'Borde',
      priority: 'Alta',
      steps,
      expected: 'Validar la regla especificada.',
      criterionIds: ['CRIT-001']
    }],
    clarifications: [],
    assumptions: []
  };
}

test('Sustituye marcador por 7 caracteres exactos', () => {
  const result = validateGeneratedPlan(
    createPlan(
      'Ingresar contrasena de 7 caracteres (ej: [[QA_LENGTH:7]])'
    ),
    options
  );

  assert.match(result.cases[0].steps, /Abcd123\)/);
  assert.doesNotMatch(result.cases[0].steps, /QA_LENGTH/);
});

test('Sustituye multiples marcadores', () => {
  const result = validateGeneratedPlan(
    createPlan('Comparar [[QA_LENGTH:7]] con [[QA_LENGTH:8]]'),
    options
  );

  assert.equal(
    result.cases[0].steps,
    'Comparar Abcd123 con Abcd1234'
  );
});

test('Rechaza marcadores fuera del limite permitido', () => {
  for (const length of [0, 257, 999]) {
    assert.throws(
      () => validateGeneratedPlan(
        createPlan(`Ingresar [[QA_LENGTH:${length}]]`),
        options
      ),
      { code: 'AI_INVALID_TEST_DATA' }
    );
  }
});

test('Rechaza marcadores malformados', () => {
  assert.throws(
    () => validateGeneratedPlan(
      createPlan('Ingresar [[QA_LENGTH:abc]]'),
      options
    ),
    { code: 'AI_INVALID_TEST_DATA' }
  );
});

test('Detecta contradicciones entre longitud y marcador', () => {
  assert.throws(
    () => validateGeneratedPlan(
      createPlan(
        'Ingresar contrasena de 7 caracteres (ej: [[QA_LENGTH:8]])'
      ),
      options
    ),
    { code: 'AI_INVALID_TEST_DATA' }
  );
});

test('Rechaza marcadores fuera de los pasos', () => {
  for (const field of ['title', 'expected']) {
    const plan = createPlan('Ingresar datos validos.');

    plan.cases[0][field] = '[[QA_LENGTH:8]]';

    assert.throws(
      () => validateGeneratedPlan(plan, options),
      { code: 'AI_INVALID_TEST_DATA' }
    );
  }
});

test('Sustituye los marcadores heredados reconocidos por el catalogo', () => {
  const result = validateGeneratedPlan(
    createPlan('Usar [[QA_EMAIL]], [[QA_PASSWORD_8]] y [[QA_PASSWORD_7]]'),
    options
  );

  assert.equal(
    result.cases[0].steps,
    'Usar qa.user@example.com, Abcd1234 y Abcd123'
  );
  assert.equal(result.cases[0].testData.length, 3);
});

test('Resuelve el contrato estructurado mediante identificadores', () => {
  const plan = createPlan(
    'Ingresar [[QA_DATA:password_min]] y contactar [[QA_DATA:user_email]]'
  );
  plan.cases[0].testData = [
    { id: 'password_min', type: 'password', length: 7 },
    { id: 'user_email', type: 'email' }
  ];

  const result = validateGeneratedPlan(plan, options);
  assert.equal(
    result.cases[0].steps,
    'Ingresar Abcd123 y contactar qa.user@example.com'
  );
  assert.deepEqual(
    result.cases[0].testData.map(({ id, type, length }) => ({ id, type, length })),
    [
      { id: 'password_min', type: 'password', length: 7 },
      { id: 'user_email', type: 'email', length: undefined }
    ]
  );
});

test('Rechaza marcadores desconocidos, con espacios o incompletos', () => {
  for (const marker of [
    '[[QA_TOKEN]]',
    '[[ QA_EMAIL ]]',
    '[[QA_PASSWORD:8]]',
    '[[QA_EMAIL]'
  ]) {
    assert.throws(
      () => validateGeneratedPlan(createPlan(`Ingresar ${marker}`), options),
      { code: 'AI_INVALID_TEST_DATA' }
    );
  }
});

test('Rechaza contratos duplicados, no usados o en campos no autorizados', () => {
  const invalidPlans = [];
  const unused = createPlan('Ingresar datos validos.');
  unused.cases[0].testData = [{ id: 'unused', type: 'text', length: 8 }];
  invalidPlans.push(unused);

  const duplicate = createPlan('Ingresar [[QA_DATA:value]]');
  duplicate.cases[0].testData = [
    { id: 'value', type: 'text', length: 8 },
    { id: 'value', type: 'password', length: 8 }
  ];
  invalidPlans.push(duplicate);

  const wrongField = createPlan('Ingresar datos validos.');
  wrongField.cases[0].title = 'Caso [[QA_DATA:value]]';
  wrongField.cases[0].testData = [{ id: 'value', type: 'text', length: 8 }];
  invalidPlans.push(wrongField);

  for (const plan of invalidPlans) {
    assert.throws(
      () => validateGeneratedPlan(plan, options),
      { code: 'AI_INVALID_TEST_DATA' }
    );
  }
});
test('Rechaza endpoints, codigos HTTP y mensajes literales inventados', () => {
  const invented = createPlan('Invocar /api/admin y esperar HTTP 201 con mensaje "Creado".');
  assert.throws(
    () => validateGeneratedPlan(invented, {
      ...options,
      sourceText: 'El usuario guarda un registro valido.'
    }),
    { code: 'AI_UNSUPPORTED_DETAIL' }
  );

  assert.doesNotThrow(() => validateGeneratedPlan(invented, {
    ...options,
    sourceText: 'Invocar /api/admin y esperar HTTP 201 con mensaje Creado.'
  }));
});
test('El esquema usa pasos estructurados sin marcadores libres', () => {
  const caseProperties = planSchema.properties.cases.items.properties;
  assert.equal(caseProperties.steps.type, 'array');
  assert.deepEqual(caseProperties.steps.items.required, ['instruction', 'testDataIds']);
  assert.equal(caseProperties.expected.pattern, undefined);
});

test('El esquema de Ollama exige longitud solo para los tipos que la admiten', () => {
  const variants = planSchema.properties.cases.items.properties.testData.items.oneOf;
  assert.ok(Array.isArray(variants), 'Cada tipo debe tener su propio contrato');
  assert.deepEqual(variants.map(v => v.properties.type.const), Object.keys(SYNTHETIC_DATA_CATALOG));
  for (const variant of variants) {
    const type = variant.properties.type.const;
    assert.equal(variant.additionalProperties, false);
    if (type === 'email') {
      assert.deepEqual(variant.required, ['id', 'type']);
      assert.equal(variant.properties.length, undefined);
    } else {
      assert.deepEqual(variant.required, ['id', 'type', 'length']);
      assert.deepEqual(variant.properties.length, {
        type: 'integer', minimum: 1, maximum: MAX_TEST_DATA_LENGTH
      });
    }
  }
});

test('Una reserva rechaza email con longitud y acepta el mismo caso con email válido', () => {
  const plan = createPlan('Completar y confirmar');
  const item = plan.cases[0];
  item.steps = [{ instruction: 'Ingresar nombre y correo', testDataIds: ['name_valid', 'email_valid'] }];
  item.testData = [
    { id: 'name_valid', type: 'text', length: 10 },
    { id: 'email_valid', type: 'email', length: 25 }
  ];
  assert.throws(() => validateGeneratedPlan(plan, options), { code: 'AI_INVALID_TEST_DATA' });
  delete item.testData[1].length;
  const [accepted] = validateGeneratedPlan(plan, options).cases;
  assert.match(accepted.steps, /email_valid=qa\.user@example\.com/);
  delete item.testData[0].length;
  assert.throws(() => validateGeneratedPlan(plan, options), { code: 'AI_INVALID_TEST_DATA' });
});
test('Renderiza pasos estructurados con datos deterministas', () => {
  const plan = createPlan('contenido legado');
  plan.cases[0].steps = [
    { instruction: 'Ingresar la clave', testDataIds: ['password_min'] },
    { instruction: 'Confirmar la operacion', testDataIds: [] }
  ];
  plan.cases[0].testData = [
    { id: 'password_min', type: 'password', length: 7 }
  ];

  const result = validateGeneratedPlan(plan, options);
  assert.equal(
    result.cases[0].steps,
    '1. Ingresar la clave (password_min=Abcd123)\n2. Confirmar la operacion'
  );
  assert.equal(result.cases[0].testData[0].value.length, 7);
});
