import { createServer } from 'node:http';
import { loadEnvFile } from 'node:process';
import { pathToFileURL } from 'node:url';
import { AppError, generatePlan } from './ai.mjs';
import { generateOllamaPlan } from './ollama.mjs';
import {
  runPostmanCollection,
  runImportedCollection
} from './postman/runner.mjs';

import {
  validateImportedCollection
} from './postman/import-validator.mjs';
const isLocal = hostname => ['localhost','127.0.0.1','[::1]'].includes(hostname);
function permittedOrigin(request) {
  try {
    const host = new URL(`http://${request.headers.host}`);
    if (!isLocal(host.hostname)) return false;
    const origin = request.headers.origin;
    return !origin || (new URL(origin).protocol === 'http:' && isLocal(new URL(origin).hostname));
  } catch { return false; }
}
async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    request.resume(); throw new AppError(415, 'Envía el requisito en el formato de la aplicación.');
  }
  const data = await new Promise((resolve, reject) => {
    let size = 0; let exceeded = false; const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > 48000) {
        if (!exceeded) {exceeded = true;chunks.length=0;reject(new AppError(413,'El requisito es demasiado largo. Usa hasta 10,000 caracteres.'));}
      } else if (!exceeded) chunks.push(chunk);
    });
    request.on('end',()=>{if(!exceeded)resolve(Buffer.concat(chunks).toString('utf8'));});
    request.on('error',()=>reject(new AppError(400,'La solicitud se interrumpió.')));
    request.on('aborted',()=>reject(new AppError(400,'La solicitud se interrumpió.')));
  });
  let body;
  try {body = JSON.parse(data);} catch {throw new AppError(400,'No pudimos leer el requisito.');}
  if (!body || typeof body.requirements !== 'string' || body.requirements.trim().length < 20 || body.requirements.length > 10000) {
    throw new AppError(400,'Describe el requisito con entre 20 y 10,000 caracteres.');
  }
  return body.requirements.trim();
}
const MAX_COLLECTION_BYTES = 262144;

async function readCollectionBody(request) {

  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers['content-type'] || ''
    )
  ) {
    request.resume();

    throw new AppError(
      415,
      'Debes enviar una colección JSON.'
    );
  }

  if (
    Number(request.headers['content-length'] || 0)
      > MAX_COLLECTION_BYTES
  ) {
    request.resume();

    throw new AppError(
      413,
      'La colección supera los 256 KB permitidos.'
    );
  }

  return new Promise((resolve, reject) => {

    let size = 0;
    let exceeded = false;

    const chunks = [];

    request.on('data', chunk => {

      if (exceeded) return;

      size += chunk.length;

      if (size > MAX_COLLECTION_BYTES) {

        exceeded = true;
        chunks.length = 0;

        reject(new AppError(
          413,
          'La colección supera el límite permitido.'
        ));

        return;
      }

      chunks.push(chunk);

    });

    request.on('end', () => {

      if (exceeded) return;

      try {

        const decoder = new TextDecoder(
          'utf-8',
          { fatal: true }
        );

        resolve(
          decoder.decode(Buffer.concat(chunks))
        );

      } catch {

        reject(new AppError(
          400,
          'La colección debe utilizar UTF-8.'
        ));

      }

    });

    request.on('error', () =>
      reject(new AppError(
        400,
        'Solicitud interrumpida.'
      ))
    );

    request.on('aborted', () =>
      reject(new AppError(
        400,
        'Solicitud cancelada.'
      ))
    );

  });
}

export function createApi({
  provider = 'ollama',
  apiKey = '',
  model = provider === 'ollama'
    ? 'qwen3:4b'
    : 'gpt-6-luna',
  fetchImpl = fetch,
  timeoutMs = provider === 'ollama'
    ? 120000
    : 45000,
  hourlyLimit = 20,
  now = Date.now,

  postmanAllowedUrls = [
    'http://127.0.0.1:3001/api/health'
  ],

  importedRunner = runImportedCollection
} = {}) {
  let inFlight = false; let attempts = [];
  let postmanInFlight = false;
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    const send = (status, body) => { if (!response.destroyed) {response.writeHead(status);response.end(JSON.stringify(body));} };
    if (!permittedOrigin(request)) {request.resume();send(403,{error:'Esta versión funciona únicamente desde tu equipo.'});return;}
    if (request.url === '/api/health' && request.method === 'GET') {
      let aiConfigured = false;

      if (provider === 'ollama') {
        try {
          const result = await fetchImpl(
            'http://127.0.0.1:11434/api/tags',
            {
              signal: AbortSignal.timeout(3000),
              redirect: 'error'
            }
          );

          if (result.ok) {
            const data = await result.json();

            aiConfigured = Array.isArray(data.models) &&
              data.models.some(item =>
                item.name === model || item.model === model
              );
          }
        } catch {
          aiConfigured = false;
        }
      } else {
        aiConfigured = Boolean(apiKey.trim());
      }

      send(200, {
        status: 'ok',
        aiConfigured,
        provider,
        model,
        version: '0.3.0'
      });

      return;
    }
    if (
      request.url === '/api/postman/import' ||
      request.url === '/api/postman/execute'
    ) {

      const executing =
        request.url === '/api/postman/execute';

      if (request.method !== 'POST') {

        request.resume();

        response.setHeader('Allow', 'POST');

        send(405, {
          error: 'Método HTTP no permitido.'
        });

        return;
      }

      const origin = request.headers.origin;

      const expectedAction = executing
        ? 'postman-execute'
        : 'postman-import';

      if (
        (
          origin &&
          ![
            'http://127.0.0.1:5173',
            'http://localhost:5173'
          ].includes(origin)
        ) ||
        request.headers['x-testpilot-action']
          !== expectedAction
      ) {

        request.resume();

        send(403, {
          error: 'Solicitud no autorizada.'
        });

        return;
      }

      if (executing && postmanInFlight) {

        request.resume();

        send(429, {
          error: 'Ya existe una ejecución activa.'
        });

        return;
      }

      let acquired = false;

      try {

        const content = await readCollectionBody(request);

        let collection;

        try {

          collection = validateImportedCollection(
            content,
            postmanAllowedUrls
          );

        } catch {

          throw new AppError(
            400,
            'Colección inválida o no autorizada.'
          );

        }

        // VALIDACION SIN EJECUCION

        if (!executing) {

          send(200, {
            status: 'validated',
            name: collection.info.name,
            requestCount: collection.item.length,
            requests: collection.item.map(item => ({
              name: item.name,
              method: item.request.method,
              url: item.request.url
            }))
          });

          return;
        }

        // CONTROL DE CONCURRENCIA

        if (postmanInFlight) {

          throw new AppError(
            429,
            'Ya existe una ejecución activa.'
          );

        }

        postmanInFlight = true;
        acquired = true;

        // EJECUCION CON VALIDACION NUEVAMENTE

        const result = await importedRunner(
          content,
          postmanAllowedUrls
        );

        send(200, result);

      } catch (error) {

        if (error instanceof AppError) {

          send(error.status, {
            error: error.message
          });

        } else {

          send(502, {
            error:
              'No se pudo completar la ejecución de Postman.'
          });

        }

      } finally {

        if (acquired) {
          postmanInFlight = false;
        }

      }

      return;
    }

    if (request.url === '/api/postman/run') {

      request.resume();

      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');

        send(405, {
          error: 'Metodo HTTP no permitido.'
        });

        return;
      }

      const origin = request.headers.origin;

      if (
        (origin &&
          !['http://127.0.0.1:5173',
            'http://localhost:5173'].includes(origin)) ||
        request.headers['x-testpilot-action'] !== 'postman-demo'
      ) {
        send(403, {
          error: 'Solicitud no autorizada.'
        });

        return;
      }

      if (
        Number(request.headers['content-length'] || 0) !== 0 ||
        request.headers['transfer-encoding']
      ) {
        send(400, {
          error: 'Este endpoint no admite datos de entrada.'
        });

        return;
      }

      if (postmanInFlight) {
        send(429, {
          error: 'Ya existe una ejecucion de Postman activa.'
        });

        return;
      }

      postmanInFlight = true;

      try {

        const collection = {
          info: {
            name: 'TestPilot AI - Demo',
            schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
          },
          item: [
            {
              name: 'Health Check',
              request: {
                method: 'GET',
                url: 'http://127.0.0.1:3001/api/health'
              }
            }
          ]
        };

        const result = await runPostmanCollection(
          JSON.stringify(collection)
        );

        send(200, result);

      } catch {

        send(502, {
          error: 'No se pudo completar la ejecucion. Verifica Postman CLI y su configuracion.'
        });

      } finally {

        postmanInFlight = false;

      }

      return;
    }

    if (request.url !== '/api/generate') {request.resume();send(404,{error:'No encontramos lo que buscas.'});return;}
    if (request.method !== 'POST') {request.resume();response.setHeader('Allow','POST');send(405,{error:'Usa el botón Generar con IA de la aplicación.'});return;}
    let timeout;
    let acquired = false;
    const controller = new AbortController();
    const abort = () => { if (!response.writableEnded) controller.abort(); };
    try {
      const requirements = await readBody(request);
      if (provider === 'openai' && !apiKey.trim()) {
        throw new AppError(
          503,
          'El proveedor de IA no está configurado.'
        );
      }
      attempts = attempts.filter(timestamp=>now()-timestamp<3600000);
      if (inFlight || attempts.length>=hourlyLimit) {
        response.setHeader('Retry-After',inFlight?'5':String(Math.max(1,Math.ceil((attempts[0]+3600000-now())/1000))));
        throw new AppError(429,inFlight?'Espera a que termine la generación actual.':'Alcanzaste el límite local de 20 generaciones por hora. Inténtalo más tarde.');
      }
      inFlight=true;acquired=true;attempts.push(now());
      response.on('close',abort);
      timeout=setTimeout(()=>controller.abort(),timeoutMs);
      const generated = provider === 'ollama'
        ? await generateOllamaPlan({
            requirements,
            fetchImpl,
            signal: controller.signal
          })
        : await generatePlan({
            requirements,
            apiKey,
            model,
            fetchImpl,
            signal: controller.signal
          });
      send(200,generated);
    } catch (error) {
      send(error instanceof AppError?error.status:500,{error:error instanceof AppError?error.message:'No pudimos generar el plan. Tus datos anteriores se conservan.'});
    } finally {
      clearTimeout(timeout);response.off('close',abort);if(acquired)inFlight=false;
    }
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {loadEnvFile();} catch (error) {if(error.code!=='ENOENT')throw error;}
  const port = Number(process.env.PORT || 3001);
  createApi().listen(port, '127.0.0.1', () => console.log(`TestPilot API: http://127.0.0.1:${port}`));
}
