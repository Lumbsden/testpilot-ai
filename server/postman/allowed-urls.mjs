
export function parsePostmanAllowedUrls(
  raw = '',
  apiPort = 3001
) {
  if (typeof raw !== 'string') {
    throw new Error(
      'La configuración de endpoints debe ser texto JSON.'
    );
  }

  if (
    !Number.isSafeInteger(apiPort) ||
    apiPort < 1 ||
    apiPort > 65535
  ) {
    throw new Error('Puerto de API inválido.');
  }

  const defaultUrl =
    `http://127.0.0.1:${apiPort}/api/health`;

  if (!raw.trim()) {
    return Object.freeze([defaultUrl]);
  }

  let values;

  try {
    values = JSON.parse(raw);
  } catch {
    throw new Error(
      'La configuración de endpoints debe ser un arreglo JSON.'
    );
  }

  if (!Array.isArray(values) || values.length > 20) {
    throw new Error(
      'Configura un máximo de 20 endpoints adicionales.'
    );
  }

  const allowed = new Set([defaultUrl]);

  for (const value of values) {

    if (
      typeof value !== 'string' ||
      value.length > 2048 ||
      /[\s?#]/.test(value) ||
      value.includes('{{')
    ) {
      throw new Error('Endpoint autorizado inválido.');
    }

    let url;

    try {
      url = new URL(value);
    } catch {
      throw new Error('Formato de URL inválido.');
    }

    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' ||
      !url.port ||
      url.username ||
      url.password ||
      url.href !== value
    ) {
      throw new Error(
        'Solo se permiten URLs locales explícitas.'
      );
    }

    if (
      Number(url.port) === Number(apiPort) &&
      url.href !== defaultUrl
    ) {
      throw new Error(
        'No se permiten otros endpoints internos de TestPilot.'
      );
    }

    allowed.add(url.href);
  }

  return Object.freeze([...allowed]);
}
