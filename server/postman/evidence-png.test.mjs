import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { createPostmanEvidencePng } from './evidence-png.mjs';

const record = {
  id: '8f34bd72-979b-4d91-b103-08d5507e92c7',
  executedAt: '2026-12-05T12:00:00.000Z',
  collectionName: 'Local test collection',
  status: 'failed',
  requests: 1,
  assertions: 1,
  passed: 0,
  failed: 1,
  requestResults: [{
    name: '1. Read health',
    method: 'GET',
    status: 'assertion-failed',
    statusCode: 503,
    durationMs: 16,
    assertions: [{ name: 'Expected service to be ready', status: 'failed' }],
    errors: []
  }]
};
const collection = {
  name: 'Local test collection',
  requests: [{
    name: '1. Read health',
    url: 'http://127.0.0.1:3001/api/health'
  }]
};

test('renders a local PNG report using only sanitized request facts', () => {
  const png = createPostmanEvidencePng({ record, collection });
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), 1400);
  assert.ok(png.readUInt32BE(20) > 400);
  const dataLength = png.readUInt32BE(33);
  assert.ok(inflateSync(png.subarray(41, 41 + dataLength)).length > 0);
});

test('rejects external, credentialed and query-string targets', () => {
  for (const url of [
    'https://example.com/api',
    'http://user:pass@127.0.0.1:3001/api',
    'http://127.0.0.1:3001/api?token=secret'
  ]) {
    assert.throws(
      () => createPostmanEvidencePng({
        record,
        collection: { ...collection, requests: [{ ...collection.requests[0], url }] }
      }),
      /destinos locales saneados/
    );
  }
});
