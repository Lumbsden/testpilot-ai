export const MAX_TEST_DATA_LENGTH = 256;
const ASCII_PATTERN = 'Abcd1234';
const EMAIL_VALUE = 'qa.user@example.com';
const TEST_DATA_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
export const testDataIdSchema = { type: 'string', pattern: TEST_DATA_ID_PATTERN.source };

export const SYNTHETIC_DATA_CATALOG = Object.freeze({
  text: Object.freeze({ requiresLength: true, generate: generateExactLength }),
  password: Object.freeze({ requiresLength: true, generate: generateExactLength }),
  email: Object.freeze({ requiresLength: false, generate: () => EMAIL_VALUE })
});

export function generateExactLength(length) {
  if (
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > MAX_TEST_DATA_LENGTH
  ) {
    throw new RangeError(
      `La longitud debe estar entre 0 y ${MAX_TEST_DATA_LENGTH}.`
    );
  }

  if (length === 0) {
    return '';
  }

  return ASCII_PATTERN
    .repeat(Math.ceil(length / ASCII_PATTERN.length))
    .slice(0, length);
}

export function createSyntheticValue(specification) {
  if (!specification || typeof specification !== 'object') {
    throw new TypeError('La especificacion de datos es obligatoria.');
  }

  const { id, type, length } = specification;
  const definition = SYNTHETIC_DATA_CATALOG[type];
  if (
    typeof id !== 'string' ||
    !TEST_DATA_ID_PATTERN.test(id) ||
    !definition ||
    Object.keys(specification).some(key => !['id', 'type', 'length'].includes(key))
  ) {
    throw new TypeError('La especificacion de datos no pertenece al catalogo.');
  }

  if (definition.requiresLength) {
    if (!Number.isSafeInteger(length) || length < 1) {
      throw new RangeError('La longitud del dato sintetico no es valida.');
    }
  } else if (length !== undefined) {
    throw new TypeError('Este tipo de dato no admite longitud.');
  }

  const value = definition.generate(length);
  return Object.freeze({ id, type, ...(length === undefined ? {} : { length }), value });
}

export function parseLegacySyntheticMarker(marker) {
  if (marker === 'QA_EMAIL') {
    return { id: 'legacy_email', type: 'email' };
  }

  const prefixes = [
    ['QA_LENGTH:', 'text'],
    ['QA_PASSWORD_', 'password']
  ];
  const match = prefixes.find(([prefix]) => marker.startsWith(prefix));
  if (!match) return null;

  const [prefix, type] = match;
  const rawLength = marker.slice(prefix.length);
  if (!/^\d{1,3}$/.test(rawLength)) return null;
  return { id: `legacy_${type}_${rawLength}`, type, length: Number(rawLength) };
}

export function validateExactLength(value, expectedLength) {
  return (
    typeof value === 'string' &&
    Number.isSafeInteger(expectedLength) &&
    expectedLength >= 0 &&
    Array.from(value).length === expectedLength
  );
}
