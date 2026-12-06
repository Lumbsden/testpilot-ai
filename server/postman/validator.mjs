
const SCHEMA =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

function isObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function allowOnlyKeys(value, keys) {
  if (!isObject(value)) {
    throw new Error('Estructura invalida.');
  }

  if (Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error('La coleccion contiene propiedades no autorizadas.');
  }
}

export function validatePostmanCollection(
  content,
  allowedUrls = []
) {
  if (
    typeof content !== 'string' ||
    Buffer.byteLength(content, 'utf8') > 262144
  ) {
    throw new Error('Archivo invalido o demasiado grande.');
  }

  let collection;

  try {
    collection = JSON.parse(content);
  } catch {
    throw new Error('JSON invalido.');
  }

  allowOnlyKeys(collection, ['info', 'item']);

  allowOnlyKeys(collection.info, ['name', 'schema']);

  if (collection.info.schema !== SCHEMA) {
    throw new Error('Formato Postman no compatible.');
  }

  if (
    !Array.isArray(collection.item) ||
    collection.item.length !== 1
  ) {
    throw new Error('Solo se permite una solicitud de demostracion.');
  }

  const item = collection.item[0];

  allowOnlyKeys(item, ['name', 'request']);
  allowOnlyKeys(item.request, ['method', 'url']);

  if (item.request.method !== 'GET') {
    throw new Error('Metodo HTTP no autorizado.');
  }

  if (
    !Array.isArray(allowedUrls) ||
    !allowedUrls.includes(item.request.url)
  ) {
    throw new Error('Destino no autorizado.');
  }

  // Reconstruir la coleccion.
  // Nunca ejecutar directamente el archivo importado.

  return {
    info: {
      name: 'TestPilot - Validated Health Check',
      schema: SCHEMA
    },
    item: [
      {
        name: 'Health Check',
        request: {
          method: 'GET',
          url: item.request.url
        },
        event: [
          {
            listen: 'test',
            script: {
              type: 'text/javascript',
              exec: [
                "pm.test('HTTP 200', () => pm.response.to.have.status(200));",
                "pm.test('Backend operativo', () => pm.expect(pm.response.json().status).to.eql('ok'));",
                "pm.test('Proveedor local', () => pm.expect(pm.response.json().provider).to.eql('ollama'));"
              ]
            }
          }
        ]
      }
    ]
  };
}
