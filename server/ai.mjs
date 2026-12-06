export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const shortText = { type: 'string', minLength: 1, maxLength: 500 };

export const planSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['cases', 'clarifications', 'assumptions'],
  properties: {
    cases: {
      type: 'array',
      minItems: 1,
      maxItems: 10,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'kind', 'priority', 'steps', 'expected'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 250 },
          kind: { type: 'string', enum: ['Positivo', 'Negativo', 'Borde'] },
          priority: { type: 'string', enum: ['Alta', 'Media', 'Baja'] },
          steps: { type: 'string', minLength: 1, maxLength: 2000 },
          expected: { type: 'string', minLength: 1, maxLength: 1000 }
        }
      }
    },
    clarifications: { type: 'array', maxItems: 6, items: shortText },
    assumptions: { type: 'array', maxItems: 6, items: shortText }
  }
};

export function validateGeneratedPlan(value) {
  const validText = (text, max) =>
    typeof text === 'string' &&
    text.trim().length > 0 &&
    text.length <= max;
  const validList = items =>
    Array.isArray(items) &&
    items.length <= 6 &&
    items.every(item => validText(item, 500));

  if (
    !value ||
    !Array.isArray(value.cases) ||
    value.cases.length < 1 ||
    value.cases.length > 10 ||
    !validList(value.clarifications) ||
    !validList(value.assumptions) ||
    !value.cases.every(item =>
      item &&
      validText(item.title, 250) &&
      ['Positivo', 'Negativo', 'Borde'].includes(item.kind) &&
      ['Alta', 'Media', 'Baja'].includes(item.priority) &&
      validText(item.steps, 2000) &&
      validText(item.expected, 1000)
    )
  ) {
    throw new AppError(
      502,
      'La IA devolvió un plan que no pudimos validar. Tu plan anterior se conserva.'
    );
  }

  return {
    cases: value.cases.map((item, index) => ({
      id: `TC-${String(index + 1).padStart(3, '0')}`,
      title: item.title.trim(),
      kind: item.kind,
      priority: item.priority,
      steps: item.steps.trim(),
      expected: item.expected.trim(),
      status: 'pending'
    })),
    clarifications: value.clarifications.map(item => item.trim()),
    assumptions: value.assumptions.map(item => item.trim())
  };
}
