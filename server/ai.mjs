import { MAX_GENERATION_BATCH_CASES } from '../shared/generation-config.mjs';
import {
  MAX_TEST_DATA_LENGTH,
  SYNTHETIC_DATA_CATALOG,
  createSyntheticValue,
  parseLegacySyntheticMarker,
  testDataIdSchema
} from './qa-test-data.mjs';

export class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

const shortText = { type: 'string', minLength: 1, maxLength: 500 };
const testDataSchema = {
  type: 'array',
  maxItems: 8,
  items: {
    oneOf: Object.entries(SYNTHETIC_DATA_CATALOG).map(([type, { requiresLength }]) => {
      const properties = { id: testDataIdSchema, type: { const: type } };
      if (requiresLength) {
        properties.length = { type: 'integer', minimum: 1, maximum: MAX_TEST_DATA_LENGTH };
      }
      return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
    })
  }
};

export const planSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['cases', 'clarifications', 'assumptions'],
  properties: {
    cases: {
      type: 'array',
      minItems: 0,
      maxItems: MAX_GENERATION_BATCH_CASES,
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'title', 'kind', 'priority', 'steps', 'expected',
          'criterionIds', 'testData'
        ],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 250 },
          kind: {
            type: 'string',
            enum: ['Positivo', 'Negativo', 'Borde', 'Seguridad']
          },
          priority: {
            type: 'string',
            enum: ['Alta', 'Media', 'Baja']
          },
          steps: {
            type: 'array',
            minItems: 1,
            maxItems: 8,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['instruction', 'testDataIds'],
              properties: {
                instruction: { type: 'string', minLength: 1, maxLength: 500 },
                testDataIds: {
                  type: 'array',
                  maxItems: 4,
                  uniqueItems: true,
                  items: testDataIdSchema
                }
              }
            }
          },
          expected: { type: 'string', minLength: 1, maxLength: 1000 },
          criterionIds: {
            type: 'array',
            minItems: 1,
            description: 'Criterios originales que este caso verifica directamente.',
            items: { type: 'string', minLength: 1, maxLength: 20 }
          },
          testData: testDataSchema
        }
      }
    },
    clarifications: { type: 'array', maxItems: 6, items: shortText },
    assumptions: { type: 'array', maxItems: 6, items: shortText }
  }
};

function invalidTestData() {
  return new AppError(
    502,
    'La IA generó datos de prueba inconsistentes. Tu plan anterior se conserva.',
    'AI_INVALID_TEST_DATA'
  );
}

function containsMarkerSyntax(text) {
  return text.includes('[[') || text.includes(']]');
}

function resolveCaseTestData(item) {
  const rawSpecifications = item.testData === undefined ? [] : item.testData;
  if (!Array.isArray(rawSpecifications) || rawSpecifications.length > 8) {
    throw invalidTestData();
  }

  const dataById = new Map();
  try {
    for (const specification of rawSpecifications) {
      const generated = createSyntheticValue(specification);
      if (dataById.has(generated.id)) throw new TypeError('Duplicate data id');
      dataById.set(generated.id, generated);
    }
  } catch {
    throw invalidTestData();
  }

  const usedIds = new Set();
  const legacyData = new Map();
  let steps;
  try {
    if (Array.isArray(item.steps)) {
      steps = item.steps.map((step, index) => {
        if (
          !step || typeof step !== 'object' ||
          Object.keys(step).some(key => !['instruction', 'testDataIds'].includes(key)) ||
          typeof step.instruction !== 'string' ||
          !step.instruction.trim() || step.instruction.length > 500 ||
          containsMarkerSyntax(step.instruction) ||
          !Array.isArray(step.testDataIds) || step.testDataIds.length > 4 ||
          new Set(step.testDataIds).size !== step.testDataIds.length
        ) throw new TypeError('Invalid structured step');

        const values = step.testDataIds.map(id => {
          const generated = dataById.get(id);
          if (!generated) throw new TypeError('Unknown structured data id');
          usedIds.add(id);
          return id + '=' + generated.value;
        });
        return (index + 1) + '. ' + step.instruction.trim() +
          (values.length ? ' (' + values.join(', ') + ')' : '');
      }).join('\n');
    } else {
      steps = item.steps.replace(/\[\[([^\[\]\r\n]{1,80})\]\]/g, (_whole, marker) => {
        if (marker.startsWith('QA_DATA:')) {
          const id = marker.slice('QA_DATA:'.length);
          const generated = dataById.get(id);
          if (!generated) throw new TypeError('Unknown structured marker');
          usedIds.add(id);
          return generated.value;
        }

        const legacy = parseLegacySyntheticMarker(marker);
        if (!legacy) throw new TypeError('Unknown legacy marker');
        const generated = createSyntheticValue(legacy);
        legacyData.set(generated.type + ':' + (generated.length ?? ''), generated);
        return generated.value;
      });
    }
  } catch {
    throw invalidTestData();
  }

  if (
    containsMarkerSyntax(steps) ||
    containsMarkerSyntax(item.title) ||
    containsMarkerSyntax(item.expected) ||
    steps.length > 2000 ||
    [...dataById.keys()].some(id => !usedIds.has(id))
  ) {
    throw invalidTestData();
  }

  return {
    steps,
    testData: [...dataById.values(), ...legacyData.values()]
  };
}
function normalizedEvidence(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
}

function assertNoUnsupportedDetails(item, sourceText) {
  if (!sourceText) return;
  const source = normalizedEvidence(sourceText);
  const generated = [item.title, item.steps, item.expected].join('\n');
  const evidencePatterns = [
    /https?:\/\/[^\s)]+/giu,
    /\/(?:api|v\d+)\/[a-z0-9_?&=./:-]+/giu,
    /\bhttp\s*[1-5]\d{2}\b/giu,
    /["“”]([^"“”]{4,120})["“”]/gu
  ];

  for (const pattern of evidencePatterns) {
    for (const match of generated.matchAll(pattern)) {
      const detail = normalizedEvidence(match[1] ?? match[0]);
      if (!source.includes(detail)) {
        throw new AppError(
          502,
          'La IA añadió detalles que no aparecen en el requisito. Tu plan anterior se conserva.',
          'AI_UNSUPPORTED_DETAIL'
        );
      }
    }
  }
}

export function validateGeneratedPlan(
  value,
  { criterionIds = [], sourceText = '', allowEmptyCases = false } = {}
) {
  const validText = (text, max) =>
    typeof text === 'string' && text.trim().length > 0 && text.length <= max;
  const validList = items =>
    Array.isArray(items) && items.length <= 6 &&
    items.every(item => validText(item, 500));

  if (
    !value ||
    !Array.isArray(value.cases) ||
    (!allowEmptyCases && value.cases.length < 1) ||
    value.cases.length > MAX_GENERATION_BATCH_CASES ||
    !validList(value.clarifications) ||
    !validList(value.assumptions) ||
    (!value.cases.length && !value.clarifications.length) ||
    !value.cases.every(item =>
      item &&
      validText(item.title, 250) &&
      ['Positivo', 'Negativo', 'Borde', 'Seguridad'].includes(item.kind) &&
      ['Alta', 'Media', 'Baja'].includes(item.priority) &&
      (
        validText(item.steps, 2000) ||
        (
          Array.isArray(item.steps) &&
          item.steps.length >= 1 &&
          item.steps.length <= 8
        )
      ) &&
      validText(item.expected, 1000) &&
      Array.isArray(item.criterionIds) &&
      item.criterionIds.length > 0 &&
      new Set(item.criterionIds).size === item.criterionIds.length &&
      item.criterionIds.every(id =>
        typeof id === 'string' && id.length <= 20 && criterionIds.includes(id)
      )
    )
  ) {
    throw new AppError(
      502,
      'La IA devolvió un plan que no pudimos validar. Tu plan anterior se conserva.'
    );
  }

  if (
    [...value.assumptions, ...value.clarifications]
      .some(text => containsMarkerSyntax(text))
  ) {
    throw invalidTestData();
  }

  const casesWithData = value.cases.map(item => {
    const resolved = resolveCaseTestData(item);
    assertNoUnsupportedDetails({ ...item, steps: resolved.steps }, sourceText);
    return { ...item, ...resolved };
  });

  // Defensa compatible para respuestas antiguas que escriban ejemplos literales.
  for (const item of casesWithData) {
    const matches = item.steps.matchAll(
      /\bcontrase(?:ñ|n)a\s+(?:de|con)\s+(?:exactamente\s+)?(\d{1,4})\s+caracteres\s*\(\s*ej(?:emplo)?\.?\s*:\s*([\p{L}\p{N}]+)\s*\)/giu
    );
    for (const match of matches) {
      if (Array.from(match[2]).length !== Number(match[1])) {
        throw invalidTestData();
      }
    }
  }

  return {
    cases: casesWithData.map((item, index) => ({
      id: `TC-${String(index + 1).padStart(3, '0')}`,
      title: item.title.trim(),
      kind: item.kind,
      priority: item.priority,
      steps: item.steps.trim(),
      expected: item.expected.trim(),
      criterionIds: [...item.criterionIds],
      testData: item.testData,
      status: 'pending'
    })),
    clarifications: value.clarifications.map(item => item.trim()),
    assumptions: value.assumptions.map(item => item.trim())
  };
}
