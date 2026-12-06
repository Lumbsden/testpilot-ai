
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stringify } from 'yaml';
import { parsePostmanSummary } from './postman/parser.mjs';

const realSummaryFixture = await readFile(
  new URL('./fixtures/postman-cli-summary.yaml', import.meta.url),
  'utf8'
);
const realExecutionsFixture = await readFile(
  new URL('./fixtures/postman-cli-executions.yaml', import.meta.url),
  'utf8'
);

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

test('Interpreta failed como una ejecucion terminada de Postman CLI', () => {
  const report = fixture();
  report.state = 'failed';
  report.stats.tests.failed = 1;

  assert.equal(parse(report).status, 'failed');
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

test('Interpreta resultados individuales de reportes CLI reales sanitizados', () => {
  const result = parsePostmanSummary(
    realSummaryFixture,
    realExecutionsFixture
  );

  assert.equal(result.status, 'error');
  assert.equal(result.requests, 4);
  assert.equal(result.requestErrors, 1);
  assert.equal(result.assertions, 4);
  assert.equal(result.failed, 3);
  assert.deepEqual(
    result.requestResults.map(request => request.status),
    [
      'passed',
      'assertion-failed',
      'assertion-failed',
      'transport-error'
    ]
  );
  assert.equal(result.requestResults[1].statusCode, 503);
  assert.equal(result.requestResults[1].durationMs, 6);
  assert.equal(result.requestResults[3].statusCode, null);
  assert.deepEqual(
    result.requestResults[3].errors,
    [{ code: 'ECONNRESET' }]
  );
});

test('No expone cuerpos, headers, stack traces ni mensajes de respuesta', () => {
  const result = parsePostmanSummary(
    realSummaryFixture,
    realExecutionsFixture
  );
  const publicReport = JSON.stringify(result);

  for (const privateField of [
    '"body"',
    '"headers"',
    '"stack"',
    '"message"'
  ]) {
    assert.ok(!publicReport.includes(privateField));
  }
});

test('Rechaza un stream individual incompatible', () => {
  const invalid = realExecutionsFixture.replace(
    'postman-cli-collection-run-executions',
    'unknown-execution-report'
  );

  assert.throws(() =>
    parsePostmanSummary(realSummaryFixture, invalid)
  );
});

test('Rechaza reportes de resumen y ejecuciones con runId distinto', () => {
  const invalid = realExecutionsFixture.replace(
    'sanitized-run-2026-01',
    'different-run'
  );

  assert.throws(() =>
    parsePostmanSummary(realSummaryFixture, invalid),
    /ejecuciones distintas/
  );
});

test('Rechaza reportes individuales incompletos', () => {
  const normalizedFixture =
    realExecutionsFixture.replace(/\r\n/g, '\n');
  const secondRequest =
    normalizedFixture.indexOf(
      '\n---\niteration: 0\nitem:\n  name: Local HTTP failure'
    );
  assert.notEqual(secondRequest, -1);
  const incomplete = normalizedFixture.slice(0, secondRequest);

  assert.throws(
    () => parsePostmanSummary(realSummaryFixture, incomplete),
    /detalle individual no coincide/
  );
});

test('Rechaza respuestas individuales con codigo HTTP invalido', () => {
  const invalid = realExecutionsFixture.replace(
    'code: 503',
    'code: 999'
  );

  assert.throws(() =>
    parsePostmanSummary(realSummaryFixture, invalid),
    /Ejecucion individual invalida/
  );
});

test('Permite resumenes reales sin tiempo promedio de respuesta', () => {
  const report = fixture();
  report.stats.timeStats.responseAverage = null;

  assert.equal(parse(report).averageResponseMs, null);
});
