import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateQaNarrative,
  validateQaNarrativeOutput
} from './qa-narrative.mjs';

const snapshot = {
  project: { name: 'Proyecto sintético' },
  summary: {
    requirements: 1,
    approvedRequirements: 1,
    activeCases: 2,
    executedCases: 2,
    pendingCases: 0,
    passedCases: 1,
    failedCases: 1,
    blockedCases: 0,
    defects: 1,
    openDefects: 1,
    postmanRuns: 1
  },
  testCases: [{
    key: 'TC-001',
    status: 'active',
    executions: [{ outcome: 'failed' }]
  }],
  apiRuns: [{
    result: {
      status: 'failed',
      requests: 1,
      passed: 0,
      failed: 1,
      requestResults: [{
        name: 'Local request',
        status: 'assertion-failed',
        statusCode: 503,
        assertions: [{ name: 'HTTP 2xx', status: 'failed' }]
      }]
    }
  }],
  defects: [{ key: 'BUG-001', status: 'open', severity: 'high' }],
  exclusions: [],
  limitations: ['Propuesta sintética para pruebas.']
};

test('proposes a reviewable narrative using local Ollama and validated facts', async () => {
  let requestUrl = '';
  let requestOptions;
  const proposal = {
    conclusion: 'La evidencia muestra un caso manual fallido y un defecto abierto.',
    recommendations: ['Revisar el defecto abierto antes de repetir la ejecución.']
  };
  const result = await generateQaNarrative({
    snapshot,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return new Response(JSON.stringify({
        done: true,
        done_reason: 'stop',
        message: { content: JSON.stringify(proposal) }
      }), { status: 200 });
    }
  });

  assert.equal(requestUrl, 'http://127.0.0.1:11434/api/chat');
  assert.equal(requestOptions.redirect, 'error');
  assert.equal(result.provider, 'ollama');
  assert.equal(result.conclusion, proposal.conclusion);
  assert.deepEqual(result.recommendations, proposal.recommendations);
  const input = JSON.parse(requestOptions.body);
  const suppliedFacts = JSON.parse(input.messages[1].content);
  assert.equal(suppliedFacts.summary.failedCases, 1);
  assert.equal(suppliedFacts.apiRuns[0].requestResults[0].statusCode, 503);
});

test('rejects invented output shapes and incomplete source metrics', async () => {
  assert.throws(
    () => validateQaNarrativeOutput({
      conclusion: 'Conclusión',
      recommendations: [],
      approval: 'approved'
    }),
    /propuesta QA inválida/
  );
  await assert.rejects(
    generateQaNarrative({
      snapshot: { ...snapshot, summary: { ...snapshot.summary, failedCases: null } },
      fetchImpl: async () => {
        throw new Error('No debe enviar métricas inválidas.');
      }
    }),
    /métricas inválidas/
  );
});
