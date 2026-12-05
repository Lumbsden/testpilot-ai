
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOllamaPlan } from './ollama.mjs';

const requirements =
  'Una API permite iniciar sesión con credenciales válidas.';

const fixture = {
  cases: [
    {
      title: 'Validar inicio de sesión',
      kind: 'Positivo',
      priority: 'Alta',
      steps: 'Enviar credenciales válidas.',
      expected: 'Inicio de sesión exitoso.'
    }
  ],
  assumptions: [],
  clarifications: []
};

function mockResponse(plan = fixture) {
  return Response.json({
    done: true,
    done_reason: 'stop',
    message: {
      content: JSON.stringify(plan)
    }
  });
}

test('Ollama genera un plan válido mediante conexión local', async () => {
  const result = await generateOllamaPlan({
    requirements,
    fetchImpl: async (url, options) => {
      assert.equal(
        url,
        'http://127.0.0.1:11434/api/chat'
      );

      const body = JSON.parse(options.body);

      assert.equal(body.model, 'qwen3:4b');
      assert.equal(body.think, false);
      assert.equal(body.stream, false);
      assert.equal(body.format.type, 'object');

      return mockResponse();
    }
  });

  assert.equal(result.provider, 'ollama');
  assert.equal(result.cases[0].status, 'pending');
});

test('Rechaza requisitos inválidos sin llamar a Ollama', async () => {
  let calls = 0;

  await assert.rejects(
    () => generateOllamaPlan({
      requirements: '',
      fetchImpl: async () => {
        calls++;
        return mockResponse();
      }
    }),
    { status: 400 }
  );

  assert.equal(calls, 0);
});

test('Controla la desconexión de Ollama', async () => {
  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      fetchImpl: async () => {
        throw new TypeError('Connection refused');
      }
    }),
    { status: 502 }
  );
});

test('Rechaza planes sin casos de prueba', async () => {
  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      fetchImpl: async () =>
        mockResponse({ ...fixture, cases: [] })
    }),
    { status: 502 }
  );
});

test('Rechaza respuestas incompletas', async () => {
  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      fetchImpl: async () => Response.json({
        done: true,
        done_reason: 'length'
      })
    }),
    { status: 502 }
  );
});

test('Controla el tiempo de espera agotado', async () => {
  const signal = AbortSignal.abort();

  await assert.rejects(
    () => generateOllamaPlan({
      requirements,
      signal,
      fetchImpl: async () => {
        throw signal.reason;
      }
    }),
    { status: 504 }
  );
});
