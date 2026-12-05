
import test from 'node:test';
import assert from 'node:assert/strict';
import { stringify } from 'yaml';
import { parsePostmanSummary } from './postman/parser.mjs';

function fixture() {
  return {
    kind: 'postman-cli-collection-run-summary',
    schemaVersion: 1,
    state: 'completed',
    meta: {
      durationMs: 147
    },
    stats: {
      iterations: {
        executed: 1,
        errors: 0
      },
      executedRequests: {
        executed: 1,
        errors: 0
      },
      prerequestScripts: {
        executed: 0,
        errors: 0
      },
      postresponseScripts: {
        executed: 1,
        errors: 0
      },
      tests: {
        executed: 5,
        failed: 0
      },
      timeStats: {
        responseAverage: 42
      }
    },
    failures: []
  };
}

function parse(report) {
  return parsePostmanSummary(stringify(report));
}

test('Interpreta una ejecucion exitosa', () => {
  const result = parse(fixture());

  assert.equal(result.status, 'passed');
  assert.equal(result.assertions, 5);
  assert.equal(result.passed, 5);
  assert.equal(result.failed, 0);
  assert.equal(result.successRate, 100);
  assert.equal(result.durationMs, 147);
  assert.equal(result.averageResponseMs, 42);
});

test('Detecta assertions fallidas', () => {
  const report = fixture();
  report.stats.tests.failed = 1;

  const result = parse(report);

  assert.equal(result.status, 'failed');
  assert.equal(result.passed, 4);
  assert.equal(result.failed, 1);
  assert.equal(result.successRate, 80);
});

test('Detecta errores de solicitudes HTTP', () => {
  const report = fixture();
  report.stats.executedRequests.errors = 1;

  assert.equal(parse(report).status, 'error');
});

test('Detecta errores de scripts', () => {
  const report = fixture();
  report.stats.postresponseScripts.errors = 1;

  assert.equal(parse(report).status, 'error');
});

test('Detecta ejecuciones incompletas', () => {
  const report = fixture();
  report.state = 'running';

  assert.equal(parse(report).status, 'incomplete');
});

test('No aprueba ejecuciones sin assertions', () => {
  const report = fixture();
  report.stats.tests.executed = 0;

  const result = parse(report);

  assert.equal(result.status, 'inconclusive');
  assert.equal(result.successRate, null);
});

test('Rechaza estadisticas inconsistentes', () => {
  const report = fixture();
  report.stats.tests.failed = 10;

  assert.throws(() => parse(report));
});

test('Rechaza versiones incompatibles', () => {
  const report = fixture();
  report.schemaVersion = 999;

  assert.throws(() => parse(report));
});

test('Rechaza claves YAML duplicadas', () => {
  assert.throws(() => parsePostmanSummary(
    'kind: example\nkind: duplicate'
  ));
});

test('Rechaza reportes demasiado grandes', () => {
  assert.throws(() => parsePostmanSummary(
    'x'.repeat(1048577)
  ));
});
