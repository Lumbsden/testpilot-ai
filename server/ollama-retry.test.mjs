import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOllamaPlan } from './ollama.mjs';

const requirements =
  'La contrasena debe contener al menos 8 caracteres.';

function mockResponse(password) {
  return new Response(JSON.stringify({
    done: true,
    done_reason: 'stop',
    message: {
      content: JSON.stringify({
        cases: [{
          title: 'Validar longitud de contrasena',
          kind: 'Borde',
          priority: 'Alta',
          steps: `Ingresar contrasena de 8 caracteres (ej: ${password})`,
          expected: 'Validar la longitud indicada.',
          criterionIds: ['CRIT-001']
        }],
        clarifications: [],
        assumptions: []
      })
    }
  }));
}

test('Recupera un lote invalido mediante un reintento', async () => {
  let attempts = 0;

  const result = await generateOllamaPlan({
    requirements,
    fetchImpl: async (url, config) => {
      attempts++;

      if (attempts === 1) {
        return mockResponse('Password123');
      }

      const body = JSON.parse(config.body);

      assert.match(
        body.messages[0].content,
        /CORRECCION/
      );

      return mockResponse('Abcd1234');
    }
  });

  assert.equal(attempts, 2);
  assert.equal(result.cases.length, 1);
  assert.equal(result.coverage.complete, true);
  assert.match(result.cases[0].steps, /Abcd1234/);
});

test('Detiene la generacion despues de dos intentos invalidos', async () => {
  let attempts = 0;

  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      fetchImpl: async () => {
        attempts++;
        return mockResponse('Password123');
      }
    }),
    { code: 'AI_INVALID_TEST_DATA' }
  );

  assert.equal(attempts, 2);
});

test('No reintenta cuando Ollama esta desconectado', async () => {
  let attempts = 0;

  await assert.rejects(() =>
    generateOllamaPlan({
      requirements,
      fetchImpl: async () => {
        attempts++;
        throw new Error('Connection failed');
      }
    })
  );

  assert.equal(attempts, 1);
});

test('Respeta la cancelacion durante el reintento', async () => {
  let attempts = 0;
  const controller = new AbortController();

  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      signal: controller.signal,
      fetchImpl: async () => {
        attempts++;

        if (attempts === 1) {
          return mockResponse('Password123');
        }

        controller.abort();
        return mockResponse('Abcd1234');
      }
    }),
    { status: 504 }
  );

  assert.equal(attempts, 2);
});