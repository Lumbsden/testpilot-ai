import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOllamaPlan } from './ollama.mjs';

const requirements = `
- El correo electronico es obligatorio.
- No se permiten usuarios duplicados.
`;

function createCase(id, title) {
  return {
    title,
    kind: 'Negativo',
    priority: 'Alta',
    steps: `Comprobar el criterio ${id}.`,
    expected: 'Se cumple la regla especificada.',
    criterionIds: [id]
  };
}

function mockResponse(cases, clarifications = []) {
  return new Response(JSON.stringify({
    done: true,
    done_reason: 'stop',
    message: {
      content: JSON.stringify({
        cases,
        clarifications,
        assumptions: []
      })
    }
  }));
}

test('Recupera automaticamente los criterios omitidos', async () => {
  const requests = [];

  const result = await generateOllamaPlan({
    requirements,
    fetchImpl: async (url, config) => {
      const body = JSON.parse(config.body);
      const input = JSON.parse(body.messages[1].content);

      requests.push(input.criteria.map(item => item.id));

      if (requests.length === 1) {
        return mockResponse([
          createCase('CRIT-001', 'Validar correo obligatorio')
        ]);
      }

      return mockResponse([
        createCase('CRIT-002', 'Validar usuarios duplicados')
      ]);
    }
  });

  assert.deepEqual(requests, [
    ['CRIT-001', 'CRIT-002'],
    ['CRIT-002']
  ]);

  assert.equal(result.cases.length, 2);
  assert.equal(result.coverage.coveredCriteria, 2);
  assert.equal(result.coverage.complete, true);

  assert.deepEqual(
    result.cases.map(item => item.id),
    ['TC-001', 'TC-002']
  );
});

test('Limita la recuperacion a una pasada adicional', async () => {
  let attempts = 0;

  const result = await generateOllamaPlan({
    requirements,
    fetchImpl: async () => {
      attempts++;

      if (attempts === 1) {
        return mockResponse([
          createCase('CRIT-001', 'Validar correo obligatorio')
        ]);
      }

      return mockResponse([], [
        'Se necesita definir como identificar usuarios duplicados.'
      ]);
    }
  });

  assert.equal(attempts, 2);
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.coveredCriteria, 1);

  assert.deepEqual(
    result.coverage.uncoveredCriteria.map(item => item.id),
    ['CRIT-002']
  );
});

test('No inicia recuperacion si no existen casos iniciales', async () => {
  let attempts = 0;

  const result = await generateOllamaPlan({
    requirements,
    fetchImpl: async () => {
      attempts++;

      return mockResponse([], [
        'Se necesita informacion adicional.'
      ]);
    }
  });

  assert.equal(attempts, 1);
  assert.equal(result.cases.length, 0);
  assert.equal(result.coverage.complete, false);
});

test('No presenta un plan parcial si falla la recuperacion', async () => {
  let attempts = 0;

  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      fetchImpl: async () => {
        attempts++;

        if (attempts === 1) {
          return mockResponse([
            createCase('CRIT-001', 'Validar correo obligatorio')
          ]);
        }

        return new Response('', { status: 503 });
      }
    }),
    { status: 502 }
  );

  assert.equal(attempts, 2);
});