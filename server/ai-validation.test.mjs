import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGeneratedPlan } from './ai.mjs';

function createPlan(length, password) {
  return {
    cases: [{
      title: 'Validación de longitud',
      kind: 'Borde',
      priority: 'Alta',
      steps: `Ingresar contraseña de ${length} caracteres (ej: ${password})`,
      expected: 'Validar la longitud indicada.',
      criterionIds: ['CRIT-001']
    }],
    clarifications: [],
    assumptions: []
  };
}

const options = {
  criterionIds: ['CRIT-001']
};

test('Acepta una contraseña de 8 caracteres', () => {
  assert.doesNotThrow(() =>
    validateGeneratedPlan(createPlan(8, 'Abcd1234'), options)
  );
});

test('Acepta una contraseña de 7 caracteres', () => {
  assert.doesNotThrow(() =>
    validateGeneratedPlan(createPlan(7, 'Abcd123'), options)
  );
});

test('Rechaza 11 caracteres cuando se esperan 8', () => {
  assert.throws(() =>
    validateGeneratedPlan(createPlan(8, 'Password123'), options),
    /datos de prueba inconsistentes/
  );
});

test('Rechaza 10 caracteres cuando se esperan 7', () => {
  assert.throws(() =>
    validateGeneratedPlan(createPlan(7, 'Password12'), options),
    /datos de prueba inconsistentes/
  );
});
test('Rechaza longitud incorrecta usando la expresion con', () => {
  const plan = createPlan(7, 'Password123');

  plan.cases[0].steps =
    'Ingresar contrasena con 7 caracteres (ej: Password123)';

  assert.throws(
    () => validateGeneratedPlan(plan, options),
    /datos de prueba inconsistentes/
  );
});

test('Acepta longitud correcta usando la expresion con', () => {
  const plan = createPlan(7, 'Abcd123');

  plan.cases[0].steps =
    'Ingresar contrasena con 7 caracteres (ej: Abcd123)';

  assert.doesNotThrow(() =>
    validateGeneratedPlan(plan, options)
  );
});