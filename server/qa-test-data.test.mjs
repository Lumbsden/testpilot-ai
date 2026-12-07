import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateExactLength,
  validateExactLength
} from './qa-test-data.mjs';

test('Genera cadenas con longitud exacta', () => {
  for (const length of [1, 7, 8, 9, 16, 32, 256]) {
    assert.equal(generateExactLength(length).length, length);
  }
});

test('Genera un campo vacio cuando la longitud es cero', () => {
  assert.equal(generateExactLength(0), '');
});

test('Genera datos ASCII verificables', () => {
  assert.match(generateExactLength(32), /^[A-Za-z0-9]+$/);
});

test('Rechaza longitudes invalidas', () => {
  for (const length of [-1, 257, 2.5, NaN, '8', null]) {
    assert.throws(
      () => generateExactLength(length),
      RangeError
    );
  }
});

test('Valida datos con longitud correcta', () => {
  assert.equal(validateExactLength('Abcd1234', 8), true);
  assert.equal(validateExactLength('Abcd123', 7), true);
  assert.equal(validateExactLength('', 0), true);
});

test('Detecta datos con longitud incorrecta', () => {
  assert.equal(validateExactLength('Password123', 7), false);
  assert.equal(validateExactLength(null, 8), false);
  assert.equal(validateExactLength('Abcd1234', -1), false);
});
test('El catalogo genera tipos conocidos y rechaza contratos desconocidos', async () => {
  const { createSyntheticValue, SYNTHETIC_DATA_CATALOG } = await import('./qa-test-data.mjs');
  assert.deepEqual(Object.keys(SYNTHETIC_DATA_CATALOG), ['text', 'password', 'email']);
  assert.equal(createSyntheticValue({ id: 'password', type: 'password', length: 7 }).value.length, 7);
  assert.equal(createSyntheticValue({ id: 'email', type: 'email' }).value, 'qa.user@example.com');
  assert.throws(() => createSyntheticValue({ id: 'token', type: 'token' }), TypeError);
  assert.throws(() => createSyntheticValue({ id: 'email', type: 'email', length: 20 }), TypeError);
});