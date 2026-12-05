
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  validateImportedCollection
} from './postman/import-validator.mjs';

const URL =
  'http://127.0.0.1:3001/api/health';

const SCHEMA =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

function fixture() {
  return {
    info: {
      name: 'QA Collection',
      schema: SCHEMA
    },
    item: [
      {
        name: 'Health Check',
        request: {
          method: 'GET',
          url: URL,
          header: []
        }
      }
    ]
  };
}

function validate(collection, allowed = [URL]) {
  return validateImportedCollection(
    JSON.stringify(collection),
    allowed
  );
}

test('accepts an authorized collection', () => {
  const result = validate(fixture());

  assert.equal(result.item.length, 1);
  assert.equal(result.item[0].request.url, URL);
  assert.equal(result.item[0].request.method, 'GET');
  assert.equal(result.item[0].event[0].listen, 'test');
});

test('accepts Postman URL objects', () => {
  const collection = fixture();

  collection.item[0].request.url = {
    raw: URL,
    host: ['127', '0', '0', '1'],
    port: '3001',
    path: ['api', 'health']
  };

  assert.equal(
    validate(collection).item[0].request.url,
    URL
  );
});

test('accepts multiple authorized requests', () => {
  const collection = fixture();

  collection.item.push(
    structuredClone(collection.item[0])
  );

  assert.equal(validate(collection).item.length, 2);
});

test('rejects unauthorized destinations', () => {
  const collection = fixture();

  collection.item[0].request.url =
    'http://127.0.0.1:9999/private';

  assert.throws(() => validate(collection));
});

test('rejects external hosts', () => {
  const collection = fixture();

  collection.item[0].request.url =
    'https://example.com/';

  assert.throws(() => validate(collection));
});

test('rejects imported scripts', () => {
  const collection = fixture();

  collection.item[0].event = [
    {
      listen: 'prerequest',
      script: {
        exec: ['console.log("untrusted")']
      }
    }
  ];

  assert.throws(() => validate(collection));
});

test('rejects write methods', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const collection = fixture();

    collection.item[0].request.method = method;

    assert.throws(() => validate(collection));
  }
});

test('rejects custom authorization headers', () => {
  const collection = fixture();

  collection.item[0].request.header = [
    {
      key: 'Authorization',
      value: 'Bearer fake-token'
    }
  ];

  assert.throws(() => validate(collection));
});

test('rejects dynamic URL variables', () => {
  const collection = fixture();

  collection.item[0].request.url =
    '{{baseUrl}}/api/health';

  assert.throws(() => validate(collection));
});

test('rejects excessive collection size', () => {
  const collection = fixture();

  collection.item = Array.from(
    { length: 21 },
    () => structuredClone(collection.item[0])
  );

  assert.throws(() => validate(collection));
});

test('rejects an empty authorization list', () => {
  assert.throws(() => validate(fixture(), []));
});

test('rejects malformed JSON', () => {
  assert.throws(() =>
    validateImportedCollection('{invalid', [URL])
  );
});
