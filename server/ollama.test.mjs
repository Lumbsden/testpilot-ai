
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
      expected: 'Inicio de sesión exitoso.',
      criterionIds: ['CRIT-001']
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
      assert.deepEqual(body.format.properties.cases.items.properties.criterionIds.items.enum, ['CRIT-001']);
      assert.deepEqual(JSON.parse(body.messages[1].content).criteria, [{
        id: 'CRIT-001',
        text: requirements
      }]);

      return mockResponse();
    }
  });
  assert.equal(result.provider, 'ollama');
  assert.equal(result.cases[0].status, 'pending');
});

  test('Procesa requisitos de distintos tamaños y conserva referencias originales', async () => {
    for (const targetLength of [100, 1000, 3000, 10000]) {
      let active = 0;
      let maximumActive = 0;
      const requirementLines = ['Criterios de aceptación:'];
      let length = requirementLines[0].length;
      let index = 1;
      while (length < targetLength - 120 || (targetLength <= 120 && index === 1)) {
        const line = `- El sistema valida y registra el criterio empresarial ${index} con resultado verificable y sin duplicar operaciones.`;
        requirementLines.push(line);
        length += line.length + 1;
        index++;
      }
      const source = requirementLines.join('\n');
      let observedCriteria = 0;
      const result = await generateOllamaPlan({
        requirements: source,
        batchTimeoutMs: 1000,
        totalTimeoutMs: 5000,
        fetchImpl: async (_url, { body }) => {
          active++;
          maximumActive = Math.max(maximumActive, active);
          const request = JSON.parse(body);
          const criteria = JSON.parse(request.messages[1].content).criteria;
          observedCriteria += criteria.length;
          assert.ok(criteria.length > 0);
          assert.ok(request.format.properties.cases.maxItems <= 3);
          active--;
            return mockResponse({
              cases: Array.from(
                { length: Math.min(3, criteria.length) },
                (_, caseIndex) => ({
                  ...fixture.cases[0],
                  title: `Caso ${criteria[0].id}-${caseIndex + 1}`,
                  criterionIds: criteria.map(item => item.id)
                })
              ),
              assumptions: [],
              clarifications: []
            });
        }
      });

      assert.ok(source.length >= targetLength - 120);
      assert.ok(source.length <= 10000);
      assert.equal(maximumActive, 1);
      assert.ok(observedCriteria > 0);
      assert.equal(result.coverage.criteria.length, observedCriteria);
      assert.equal(result.coverage.complete, true);
      assert.ok(result.cases.length > 0);
      if (targetLength === 10000) assert.ok(result.cases.length > 10);
    }
  });

  test('Consolida casos duplicados, combina referencias y asigna identificadores únicos', async () => {
    const first = `Criterios de aceptación:\n- ${'A'.repeat(1700)}.`;
    const second = `Criterios de aceptación:\n- ${'B'.repeat(1700)}.`;
    const requirements = `${first}\n\n${second}`;
    let calls = 0;
    const result = await generateOllamaPlan({
      requirements,
      batchTimeoutMs: 1000,
      totalTimeoutMs: 5000,
      fetchImpl: async (_url, { body }) => {
        calls++;
        const criteria = JSON.parse(JSON.parse(body).messages[1].content).criteria;
        return mockResponse({
          cases: [{
            ...fixture.cases[0],
            title: 'Escenario duplicado',
            steps: '1. Ejecutar el mismo escenario.',
            expected: 'Se obtiene el resultado esperado.',
            criterionIds: criteria.map(item => item.id)
          }],
          assumptions: [],
          clarifications: []
        });
      }
    });

    assert.equal(calls, 2);
    assert.equal(result.cases.length, 1);
    assert.equal(result.cases[0].id, 'TC-001');
    assert.deepEqual(result.cases[0].criterionIds, ['CRIT-001', 'CRIT-002']);
    assert.equal(result.coverage.complete, true);
  });

  test('Devuelve cobertura explícita y aclaraciones cuando no puede generar casos', async () => {
    const result = await generateOllamaPlan({
      requirements: 'La empresa necesita un sistema para gestionar sus operaciones.',
      fetchImpl: async () => mockResponse({
        cases: [],
        assumptions: [],
        clarifications: ['¿Qué operaciones deben gestionarse?']
      })
    });

    assert.equal(result.cases.length, 0);
    assert.equal(result.clarifications[0], '¿Qué operaciones deben gestionarse?');
    assert.equal(result.coverage.complete, false);
    assert.equal(result.coverage.uncoveredCriteria[0].id, 'CRIT-001');
  });

  test('Descarta el resultado completo si falla un lote y cancela el timeout por lote', async () => {
    const requirements = `Criterios de aceptación:\n- ${'A'.repeat(1700)}.\n\nCriterios de aceptación:\n- ${'B'.repeat(1700)}.`;
    let calls = 0;
    await assert.rejects(() => generateOllamaPlan({
      requirements,
      batchTimeoutMs: 1000,
      totalTimeoutMs: 5000,
      fetchImpl: async () => {
        calls++;
        return calls === 1
          ? mockResponse()
          : Response.json({ done: true, done_reason: 'length' });
      }
    }), { status: 502 });
    assert.equal(calls, 2);

    await assert.rejects(() => generateOllamaPlan({
      requirements,
      batchTimeoutMs: 10,
      totalTimeoutMs: 1000,
      fetchImpl: async (_url, { signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
    }), { status: 504 });
  });

  test('El presupuesto global cancela los lotes siguientes sin devolver el parcial', async () => {
    const requirements = `Criterios de aceptación:\n- ${'A'.repeat(1700)}.\n\nCriterios de aceptación:\n- ${'B'.repeat(1700)}.`;
    let calls = 0;
    await assert.rejects(() => generateOllamaPlan({
      requirements,
      batchTimeoutMs: 100,
      totalTimeoutMs: 100,
      fetchImpl: async (_url, { body, signal }) => {
        calls++;
        if (calls === 1) {
          const criteria = JSON.parse(JSON.parse(body).messages[1].content).criteria;
          return mockResponse({
            cases: [{
              ...fixture.cases[0],
              criterionIds: criteria.map(item => item.id)
            }],
            assumptions: [],
            clarifications: []
          });
        }
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
    }), { status: 504 });
    assert.equal(calls, 2);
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

test('Reconoce referencias AC sin dos puntos y agrupa criterios simples de forma adaptativa', async () => {
  const requirements = Array.from({ length: 7 }, (_, index) =>
    'AC-' + String(index + 1).padStart(3, '0') +
    ' El campo sintetico ' + (index + 1) + ' es obligatorio y debe validarse.'
  ).join('\n');
  const batches = [];

  const result = await generateOllamaPlan({
    requirements,
    fetchImpl: async (_url, options) => {
      const criteria = JSON.parse(JSON.parse(options.body).messages[1].content).criteria;
      batches.push(criteria);
      return mockResponse({
        cases: [{
          title: 'Validar criterios del lote',
          kind: 'Positivo',
          priority: 'Alta',
          steps: 'Ingresar datos sinteticos validos.',
          expected: 'La regla indicada se cumple.',
          criterionIds: criteria.map(item => item.id)
        }],
        clarifications: [],
        assumptions: []
      });
    }
  });

  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map(batch => batch.length), [5, 2]);
  assert.equal(result.coverage.totalCriteria, 7);
  assert.ok(result.coverage.criteria.every((item, index) =>
    item.text.startsWith('AC-' + String(index + 1).padStart(3, '0'))
  ));
});