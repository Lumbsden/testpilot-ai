import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateQaDefectDraft,
  validateQaDefectDraft
} from './qa-defect-draft.mjs';
import { AppError } from './ai.mjs';

const request = {
  name: '2. Verify service status',
  method: 'GET',
  status: 'assertion-failed',
  statusCode: 503,
  durationMs: 42,
  assertions: [{ name: 'HTTP 2xx', status: 'failed' }],
  errors: []
};
const testCases = [{
  key: 'TC-2',
  title: 'Detect unavailable service',
  preconditions: 'The local test service is running.',
  steps: ['Request the service status endpoint.'],
  expected: 'The response is successful.'
}];
const draft = {
  title: 'El servicio devuelve HTTP 503',
  description: 'El resultado de ejecución registró HTTP 503 y falló la assertion HTTP 2xx.',
  reproductionSteps: '1. Ejecutar el caso TC-2. 2. Consultar el resultado registrado.',
  expectedResult: 'La respuesta debe ser HTTP 2xx.',
  observedResult: 'La respuesta registrada fue HTTP 503.',
  severity: 'medium',
  priority: 'medium',
  hypotheses: ['La indisponibilidad puede ser temporal; debe investigarse.']
};

test('Builds a reviewable defect draft from failed request facts using local Ollama', async () => {
  let prompt;
  const result = await generateQaDefectDraft({
    request,
    testCases,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      prompt = JSON.parse(options.body);
      return Response.json({
        done: true,
        done_reason: 'stop',
        message: { content: JSON.stringify(draft) }
      });
    }
  });
  assert.equal(result.provider, 'ollama');
  assert.deepEqual(result.draft, draft);
  const userFacts = prompt.messages[1].content;
  assert.equal(userFacts.includes('statusCode'), true);
  assert.equal(userFacts.includes('The response is successful.'), true);
  assert.equal(userFacts.includes('response body'), false);
  assert.equal(userFacts.includes('http://'), false);
});

test('Refuses successful requests and malformed model output', async () => {
  await assert.rejects(
    generateQaDefectDraft({
      request: { ...request, status: 'passed' },
      testCases,
      fetchImpl: async () => {
        throw new Error('Must not call Ollama for a passing request.');
      }
    }),
    error => error instanceof AppError && error.status === 400
  );
  assert.throws(
    () => validateQaDefectDraft({ ...draft, severity: 'urgent' }),
    error => error instanceof AppError && error.status === 502
  );
});
