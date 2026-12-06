
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePostmanCollection
} from './postman/validator.mjs';

function fixture() {
  return {
    info: {
      name: 'Demo',
      schema:
        'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    },
    item: [
      {
        name: 'Health Check',
        request: {
          method: 'GET',
          url: 'http://127.0.0.1:3001/api/health'
        }
      }
    ]
  };
}

function validate(
  collection,
  allowedUrls = ['http://127.0.0.1:3001/api/health']
) {
  return validatePostmanCollection(
    JSON.stringify(collection),
    allowedUrls
  );
}

test('Acepta una coleccion local autorizada', () => {
  const result = validate(fixture());

  assert.equal(result.item.length, 1);
  assert.equal(result.item[0].request.method, 'GET');
  assert.equal(
    result.item[0].event[0].script.exec.length,
    3
  );
});

test('Rechaza destinos externos', () => {
  const collection = fixture();

  collection.item[0].request.url =
    'https://example.com';

  assert.throws(() => validate(collection));
});

test('Acepta el endpoint de salud de un puerto configurado', () => {
  const collection = fixture();
  const configuredUrl =
    'http://127.0.0.1:4312/api/health';
  collection.item[0].request.url = configuredUrl;

  assert.equal(
    validate(collection, [configuredUrl]).item[0].request.url,
    configuredUrl
  );
});

test('No conserva el endpoint predeterminado si no esta autorizado', () => {
  assert.throws(() =>
    validate(fixture(), [])
  );
});

test('Rechaza metodos HTTP no autorizados', () => {
  const collection = fixture();
  collection.item[0].request.method = 'DELETE';

  assert.throws(() => validate(collection));
});

test('Rechaza scripts importados', () => {
  const collection = fixture();

  collection.item[0].event = [
    { listen: 'prerequest' }
  ];

  assert.throws(() => validate(collection));
});

test('Rechaza encabezados importados', () => {
  const collection = fixture();

  collection.item[0].request.header = [];

  assert.throws(() => validate(collection));
});

test('Rechaza variables importadas', () => {
  const collection = fixture();

  collection.variable = [];

  assert.throws(() => validate(collection));
});

test('Rechaza JSON invalido', () => {
  assert.throws(() =>
    validatePostmanCollection('JSON invalido')
  );
});

test('Rechaza archivos demasiado grandes', () => {
  assert.throws(() =>
    validatePostmanCollection('x'.repeat(262145))
  );
});
