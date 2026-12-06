import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePostmanAllowedUrls
} from './postman/allowed-urls.mjs';

test('usa el puerto real para el endpoint predeterminado', () => {
  const allowed = parsePostmanAllowedUrls('', 4312);
  assert.deepEqual(allowed, ['http://127.0.0.1:4312/api/health']);
  assert.ok(!allowed.includes('http://127.0.0.1:3001/api/health'));
});

test('acepta endpoints locales adicionales validos', () => {
  const result = parsePostmanAllowedUrls(
    '["http://127.0.0.1:4000/api/status"]',
    4312
  );

  assert.deepEqual(
    result,
    [
      'http://127.0.0.1:4312/api/health',
      'http://127.0.0.1:4000/api/status'
    ]
  );
});

test('rechaza JSON invalido', () => {
  assert.throws(
    () => parsePostmanAllowedUrls('{bad', 4312),
    /arreglo JSON/
  );
});

test('rechaza URLs externas', () => {
  assert.throws(
    () => parsePostmanAllowedUrls(
      '["https://example.com/api/status"]',
      4312
    )
  );
});

test('rechaza otros endpoints internos del backend', () => {
  assert.throws(
    () => parsePostmanAllowedUrls(
      '["http://127.0.0.1:4312/api/private"]',
      4312
    )
  );
});

test('rechaza variables, credenciales, fragmentos y consultas', () => {
  for (const url of [
    '{{baseUrl}}/api/status',
    'http://user:pass@127.0.0.1:4000/api/status',
    'http://127.0.0.1:4000/api/status?token=x',
    'http://127.0.0.1:4000/api/status#fragment'
  ]) {
    assert.throws(
      () => parsePostmanAllowedUrls(
        JSON.stringify([url]),
        4312
      )
    );
  }
});

test('rechaza puertos invalidos', () => {
  assert.throws(() => parsePostmanAllowedUrls('', 0));
  assert.throws(() => parsePostmanAllowedUrls('', 70000));
  assert.throws(() => parsePostmanAllowedUrls([], 4312));
});
