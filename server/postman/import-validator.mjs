
import { sanitizeReportText } from './sanitize.mjs';

const SCHEMA =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

const MAX_BYTES = 262144;
const MAX_REQUESTS = 20;

function isObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function allowOnlyKeys(value, allowed) {
  if (!isObject(value)) {
    throw new Error('Estructura inválida.');
  }

  if (Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Error('Propiedad no autorizada en la colección.');
  }
}

function safeName(value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    value.includes('{{')
  ) {
    throw new Error('Nombre de solicitud inválido.');
  }

  return sanitizeReportText(value.trim(), 120);
}

function localUrl(raw) {
  if (
    typeof raw !== 'string' ||
    raw.includes('{{') ||
    raw.includes('?') ||
    raw.includes('#')
  ) {
    throw new Error('URL no compatible.');
  }

  let url;

  try {
    url = new URL(raw);
  } catch {
    throw new Error('URL inválida.');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.username ||
    url.password ||
    url.href !== raw
  ) {
    throw new Error('Destino local no autorizado.');
  }

  return url.href;
}

export function validateImportedCollection(
  content,
  allowedUrls = []
) {
  if (
    typeof content !== 'string' ||
    Buffer.byteLength(content, 'utf8') > MAX_BYTES
  ) {
    throw new Error('Archivo inválido o demasiado grande.');
  }

  if (
    !Array.isArray(allowedUrls) ||
    allowedUrls.length === 0
  ) {
    throw new Error('No existen destinos autorizados.');
  }

  const approved = new Set(
    allowedUrls.map(localUrl)
  );

  let collection;

  try {
    collection = JSON.parse(content);
  } catch {
    throw new Error('JSON inválido.');
  }

  allowOnlyKeys(collection, ['info', 'item']);

  if (
    collection.info?.name !== undefined &&
    typeof collection.info.name !== 'string'
  ) {
    throw new Error('Nombre de colección inválido.');
  }

  if (
    !isObject(collection.info) ||
    collection.info.schema !== SCHEMA
  ) {
    throw new Error('Formato Postman no compatible.');
  }

  const collectionName =
    collection.info.name === undefined
      ? 'Imported Collection'
      : safeName(collection.info.name);

  if (
    !Array.isArray(collection.item) ||
    collection.item.length === 0 ||
    collection.item.length > MAX_REQUESTS
  ) {
    throw new Error('Se permiten entre 1 y 20 solicitudes.');
  }

  const items = collection.item.map((item, index) => {
    allowOnlyKeys(item, [
      'name',
      'request',
      'response'
    ]);

    allowOnlyKeys(item.request, [
      'method',
      'url',
      'header',
      'description'
    ]);

    if (item.request.method !== 'GET') {
      throw new Error('Método HTTP no autorizado.');
    }

    if (
      item.request.header !== undefined &&
      (
        !Array.isArray(item.request.header) ||
        item.request.header.length > 0
      )
    ) {
      throw new Error('Headers personalizados no permitidos.');
    }

    const sourceUrl = item.request.url;

    const raw = typeof sourceUrl === 'string'
      ? sourceUrl
      : isObject(sourceUrl)
        ? sourceUrl.raw
        : null;

    const url = localUrl(raw);

    if (!approved.has(url)) {
      throw new Error('Destino fuera de la lista autorizada.');
    }

    const name = safeName(item.name);

    // Reconstrucción controlada.
    // No ejecutar scripts del archivo importado.

    return {
      name: `${index + 1}. ${name}`,
      request: {
        method: 'GET',
        url
      },
      event: [
        {
          listen: 'test',
          script: {
            type: 'text/javascript',
            exec: [
              "pm.test('HTTP 2xx', () => {",
              "  pm.expect(pm.response.code).to.be.within(200, 299);",
              "});"
            ]
          }
        }
      ]
    };
  });

  return {
    info: {
      name: collectionName,
      schema: SCHEMA
    },
    item: items
  };
}
