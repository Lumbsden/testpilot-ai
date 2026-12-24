import { findGenerationProfile } from '../shared/generation-profiles.mjs';
import { createServer } from 'node:http';
import { loadEnvFile } from 'node:process';
import { pathToFileURL } from 'node:url';
import packageMetadata from '../package.json' with { type: 'json' };
import { serveStatic } from './static.mjs';
import { AppError } from './ai.mjs';
import { generateOllamaPlan, listOllamaModels } from './ollama.mjs';
import { AiConfigStore } from './ai-config-store.mjs';
import {
  AI_PROVIDER_OLLAMA,
  DEFAULT_AI_MODEL,
  isInstalledModel,
  normalizeAiModel
} from '../shared/ai-config.mjs';
import {
  DEFAULT_GENERATION_BATCH_TIMEOUT_MS,
  DEFAULT_GENERATION_TOTAL_TIMEOUT_MS,
  MAX_GENERATION_REQUIREMENT_CHARS,
  getGenerationTimeouts
} from '../shared/generation-config.mjs';
import {
  runPostmanCollection,
  runImportedCollection,
  isPostmanCliAvailable
} from './postman/runner.mjs';

import {
  validateImportedCollection
} from './postman/import-validator.mjs';
import {
  parsePostmanAllowedUrls
} from './postman/allowed-urls.mjs';
import {
  HistoryStoreError,
  PostmanHistoryStore
} from './postman/history-store.mjs';
import {
  analyzePostmanFailure
} from './postman/failure-analysis.mjs';
import {
  QaStoreError,
  QaWorkspaceStore,
  MAX_QA_PROJECTS,
  QA_PROJECT_MAX_FILE_BYTES
} from './qa-store.mjs';
import {
  QaDomainStore,
  QaDomainStoreError,
  QA_DOMAIN_MAX_FILE_BYTES
} from './qa-domain-store.mjs';
import {
  QaDocumentStore,
  QaDocumentStoreError,
  QA_DOCUMENT_MAX_FILE_BYTES,
  QA_EVIDENCE_MAX_BYTES,
  QA_EVIDENCE_MAX_TOTAL_BYTES
} from './qa-document-store.mjs';
import {
  createQaReportSnapshot,
  toQaReportCsv,
  toQaReportDocx,
  toQaReportMarkdown,
  toQaReportMarkdownPackage
} from './qa-report.mjs';
import { generateQaNarrative } from './qa-narrative.mjs';
import { generateQaDefectDraft } from './qa-defect-draft.mjs';
import { createPostmanEvidencePng } from './postman/evidence-png.mjs';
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
  if (!body || typeof body.requirements !== 'string' || body.requirements.trim().length < 20 || body.requirements.length > MAX_GENERATION_REQUIREMENT_CHARS) {
    throw new AppError(400,'Describe el requisito con entre 20 y 10,000 caracteres.');
  }
  if (body.profile !== undefined && !findGenerationProfile(body.profile)) {
    throw new AppError(400, 'Perfil de generación desconocido.');
  }
  return { requirements: body.requirements.trim(), profile: body.profile };
}
async function readQaBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    request.resume();
    throw new AppError(415, 'Envía los datos en formato JSON.');
  }
  const content = await new Promise((resolve, reject) => {
    let size = 0;
    let exceeded = false;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > 32768) {
        exceeded = true;
        chunks.length = 0;
        reject(new AppError(413, 'Los datos del proyecto son demasiado grandes.'));
      } else if (!exceeded) {
        chunks.push(chunk);
      }
    });
    request.on('end', () => {
      if (!exceeded) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', () => reject(new AppError(400, 'La solicitud se interrumpió.')));
    request.on('aborted', () => reject(new AppError(400, 'La solicitud se interrumpió.')));
  });
  try {
    return JSON.parse(content);
  } catch {
    throw new AppError(400, 'No pudimos leer los datos del proyecto.');
  }
}
async function readEvidenceBody(request) {
  const declaredSize = Number(request.headers['content-length'] || 0);
  if (declaredSize > QA_EVIDENCE_MAX_BYTES) {
    request.resume();
    throw new AppError(413, 'La evidencia supera el límite de 5 MiB.');
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    let exceeded = false;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > QA_EVIDENCE_MAX_BYTES) {
        if (!exceeded) {
          exceeded = true;
          chunks.length = 0;
          reject(new AppError(413, 'La evidencia supera el límite de 5 MiB.'));
        }
      } else if (!exceeded) {
        chunks.push(chunk);
      }
    });
    request.on('end', () => {
      if (!exceeded) resolve(Buffer.concat(chunks));
    });
    request.on('error', () => reject(new AppError(400, 'La carga de evidencia se interrumpió.')));
    request.on('aborted', () => reject(new AppError(400, 'La carga de evidencia se canceló.')));
  });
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

async function getOllamaStatus(fetchImpl, aiConfig) {
  const result = await listOllamaModels({ fetchImpl });
  return {
    available: result.available,
    modelAvailable: result.available && isInstalledModel(result.models, aiConfig.model),
    models: result.models,
    provider: aiConfig.provider,
    model: aiConfig.model,
    defaultModel: DEFAULT_AI_MODEL
  };
}

export function createApi({
  model = DEFAULT_AI_MODEL,
  fetchImpl = fetch,
  timeoutMs = 120000,
  batchTimeoutMs = DEFAULT_GENERATION_BATCH_TIMEOUT_MS,
  totalTimeoutMs = DEFAULT_GENERATION_TOTAL_TIMEOUT_MS,
  hourlyLimit = 20,
  now = Date.now,

  apiPort = 3001,

  postmanAllowedUrls =
    parsePostmanAllowedUrls('', apiPort),

  importedRunner = runImportedCollection,
  demoRunner = runPostmanCollection,
  historyStore = new PostmanHistoryStore(),
  qaStore = new QaWorkspaceStore(),
  qaDomainStore = new QaDomainStore(),
  qaDocumentStore = new QaDocumentStore(),
  postmanCliCheck = isPostmanCliAvailable,
  aiConfigStore = new AiConfigStore({ defaultModel: model }),
  staticDirectory
} = {}) {
  let inFlight = false; let attempts = [];
  let postmanInFlight = false;
  let aiConfig = null;

  async function getAiConfig() {
    if (aiConfig) return aiConfig;
    try {
      aiConfig = await aiConfigStore.load();
      return aiConfig;
    } catch {
      throw new AppError(500, 'No se pudo leer la configuraciÃ³n local de IA.');
    }
  }

  async function getOllamaState() {
    const config = await getAiConfig();
    return getOllamaStatus(fetchImpl, config);
  }

  async function getActiveModel() {
    return (await getAiConfig()).model;
  }

  async function persistExecution(collectionName, result) {
    try {
      const record = await historyStore.saveExecution(
        collectionName,
        result
      );
      return {
        saved: true,
        id: record.id
      };
    } catch (error) {
      console.error(
        'TestPilot no pudo guardar la ejecución en el historial:',
        error instanceof Error ? error.message : 'Error desconocido.'
      );
      return {
        saved: false,
        message:
          'La ejecución terminó, pero no se pudo guardar en el historial.'
      };
    }
  }

  async function executeApiAutomation(projectId, automationId) {
    const automation = await qaDomainStore.getApiAutomation(
      projectId,
      automationId
    );
    if (!automation) {
      throw new QaDomainStoreError('No encontramos la configuración Postman.', 404);
    }

    const content = JSON.stringify({
      info: {
        name: automation.name,
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
      },
      item: automation.requests.map(request => ({
        name: request.name,
        request: { method: 'GET', url: request.url }
      }))
    });
    let collection;
    try {
      collection = validateImportedCollection(content, postmanAllowedUrls);
    } catch {
      throw new AppError(400, 'La configuración ya no cumple la lista local de destinos autorizados.');
    }

    const result = await importedRunner(content, postmanAllowedUrls);
    const history = await persistExecution(automation.name, result);
    if (!history.saved) {
      return {
        ...result,
        history,
        association: {
          saved: false,
          message: 'No se vinculó al proyecto porque la ejecución no quedó guardada en el historial.'
        },
        evidence: { saved: false }
      };
    }

    const historyRecord = await historyStore.getExecution(history.id);
    if (
      !historyRecord ||
      historyRecord.requestResults.length !== collection.item.length ||
      historyRecord.requestResults.some((request, index) =>
        request.name !== collection.item[index].name
      )
    ) {
      throw new AppError(502, 'El historial no coincide con las solicitudes ejecutadas; no se creó el vínculo QA.');
    }

    const requestMappings = automation.requests.map((request, requestIndex) => ({
      requestIndex,
      fingerprint: historyRecord.requestResults[requestIndex].fingerprint,
      testCaseIds: request.testCaseIds
    }));
    const testCaseIds = [...new Set(
      requestMappings.flatMap(mapping => mapping.testCaseIds)
    )];
    const link = await qaDomainStore.createApiRunLink(projectId, {
      historyExecutionId: history.id,
      testCaseIds,
      requestMappings
    });

    let evidence;
    try {
      const bytes = createPostmanEvidencePng({
        record: historyRecord,
        collection: {
          name: collection.info.name,
          requests: collection.item.map(item => ({
            name: item.name,
            url: item.request.url
          }))
        }
      });
      const metadata = await qaDocumentStore.addEvidence(
        projectId,
        {
          entityType: 'apiRun',
          entityId: link.id,
          fileName: `postman-evidence-${history.id}.png`,
          mediaType: 'image/png',
          uploadedBy: 'TestPilot AI'
        },
        bytes,
        [link.id]
      );
      evidence = { saved: true, metadata };
    } catch (error) {
      console.error(
        'TestPilot no pudo guardar la evidencia Postman generada:',
        error instanceof Error ? error.message : 'Error desconocido.'
      );
      evidence = {
        saved: false,
        message: 'La ejecución y su vínculo se guardaron, pero no se pudo guardar la evidencia PNG.'
      };
    }

    return {
      ...result,
      history,
      association: { saved: true, link },
      evidence
    };
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'"
    );
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()'
    );
    const send = (status, body) => { if (!response.destroyed) {response.writeHead(status);response.end(JSON.stringify(body));} };
    if (!permittedOrigin(request)) {request.resume();send(403,{error:'Esta versión funciona únicamente desde tu equipo.'});return;}
    if (request.url === '/api/health' && request.method === 'GET') {
      const ollama = await getOllamaState();

      send(200, {
        status: 'ok',
        aiConfigured: ollama.modelAvailable,
        provider: ollama.provider,
        model: ollama.model,
        defaultModel: ollama.defaultModel,
        models: ollama.models,
        modelAvailable: ollama.modelAvailable,
        version: packageMetadata.version
      });

      return;
    }
    if (request.url === '/api/diagnostics') {
      if (request.method !== 'GET') {
        request.resume();
        response.setHeader('Allow', 'GET');
        send(405, { error: 'Método HTTP no permitido.' });
        return;
      }
      if (request.headers['x-testpilot-action'] !== 'qa-diagnostics-read') {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }

      const [ollama, postmanAvailable] = await Promise.all([
        getOllamaState(),
        postmanCliCheck()
      ]);
      let projectCount = null;
      let projectIndexAvailable = false;
      try {
        projectCount = (await qaStore.listProjects()).length;
        projectIndexAvailable = true;
      } catch {
        projectCount = null;
      }

      send(200, {
        engine: {
          provider: ollama.provider,
          model: ollama.model,
          defaultModel: ollama.defaultModel,
          models: ollama.models,
          available: ollama.available,
          modelAvailable: ollama.modelAvailable
        },
        postmanCli: {
          available: postmanAvailable
        },
        storage: {
          type: 'JSON local',
          projectIndexAvailable,
          projectCount,
          limits: {
            projects: MAX_QA_PROJECTS,
            projectIndexBytes: QA_PROJECT_MAX_FILE_BYTES,
            projectDataBytes: QA_DOMAIN_MAX_FILE_BYTES,
            documentStoreBytes: QA_DOCUMENT_MAX_FILE_BYTES,
            evidenceFileBytes: QA_EVIDENCE_MAX_BYTES,
            evidenceTotalBytes: QA_EVIDENCE_MAX_TOTAL_BYTES
          }
        },
        diagnostic: projectIndexAvailable
          ? 'El índice local de proyectos se puede leer. La integridad de cada espacio se valida al consultarlo.'
          : 'No se pudo leer el índice local de proyectos. Revisa permisos o integridad del almacenamiento.'
      });
      return;
    }
    if (request.url === '/api/ai/models') {
      if (request.method !== 'GET') {
        request.resume();
        response.setHeader('Allow', 'GET');
        send(405, { error: 'Metodo HTTP no permitido.' });
        return;
      }
      if (request.headers['x-testpilot-action'] !== 'qa-ai-models-read') {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }
      const ollama = await getOllamaState();
      send(200, ollama);
      return;
    }
    if (request.url === '/api/ai/config') {
      if (request.method !== 'PATCH') {
        request.resume();
        response.setHeader('Allow', 'PATCH');
        send(405, { error: 'Metodo HTTP no permitido.' });
        return;
      }
      if (request.headers['x-testpilot-action'] !== 'qa-ai-config-update') {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }
      if (inFlight) {
        request.resume();
        send(409, { error: 'No se puede cambiar el modelo durante una generacion activa.' });
        return;
      }
      try {
        const body = await readQaBody(request);
        const requestedModel = normalizeAiModel(body?.model);
        if (body?.provider !== undefined && body.provider !== AI_PROVIDER_OLLAMA) {
          throw new AppError(400, 'Solo se admite el proveedor Ollama local.');
        }
        if (!requestedModel) {
          throw new AppError(400, 'El modelo local seleccionado no es valido.');
        }
        const ollama = await getOllamaState();
        if (!ollama.available) {
          throw new AppError(503, 'Ollama no esta disponible.');
        }
        if (!isInstalledModel(ollama.models, requestedModel)) {
          throw new AppError(409, 'El modelo seleccionado no esta instalado. No se cambio la configuracion.');
        }
        aiConfig = await aiConfigStore.save({
          provider: AI_PROVIDER_OLLAMA,
          model: requestedModel
        });
        send(200, {
          ...ollama,
          provider: aiConfig.provider,
          model: aiConfig.model,
          modelAvailable: true
        });
      } catch (error) {
        send(error instanceof AppError ? error.status : 500, {
          error: error instanceof AppError ? error.message : 'No se pudo guardar la configuracion local.'
        });
      }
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

      const expectedAction = executing
        ? 'postman-execute'
        : 'postman-import';

      if (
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

        const history = await persistExecution(
          collection.info.name,
          result
        );

        send(200, {
          ...result,
          history
        });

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

      if (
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
                url: `http://127.0.0.1:${apiPort}/api/health`
              }
            }
          ]
        };

        const result = await demoRunner(
          JSON.stringify(collection),
          postmanAllowedUrls
        );

        const history = await persistExecution(
          collection.info.name,
          result
        );

        send(200, {
          ...result,
          history
        });

      } catch {

        send(502, {
          error: 'No se pudo completar la ejecucion. Verifica Postman CLI y su configuracion.'
        });

      } finally {

        postmanInFlight = false;

      }

      return;

    }

    const historyUrl = new URL(
      request.url || '/',
      'http://127.0.0.1'
    );
    const historyRoot = '/api/postman/history';

    if (
      historyUrl.pathname === historyRoot ||
      historyUrl.pathname.startsWith(`${historyRoot}/`)
    ) {
      const expectedHistoryAction =
        historyUrl.pathname.endsWith('/analyze')
          ? 'postman-history-analyze'
          : request.method === 'DELETE'
            ? 'postman-history-delete'
            : 'postman-history-read';

      if (request.headers['x-testpilot-action'] !== expectedHistoryAction) {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }

      if (historyUrl.pathname === historyRoot) {
        request.resume();
        if (request.method !== 'GET') {
          response.setHeader('Allow', 'GET');
          send(405, { error: 'Método HTTP no permitido.' });
          return;
        }

        const rawLimit = historyUrl.searchParams.get('limit');
        const rawOffset = historyUrl.searchParams.get('offset');
        const limit = rawLimit === null ? 25 : Number(rawLimit);
        const offset = rawOffset === null ? 0 : Number(rawOffset);
        const status = historyUrl.searchParams.get('status') || undefined;
        const collection =
          historyUrl.searchParams.get('collection') || undefined;
        const from = historyUrl.searchParams.get('from') || undefined;
        const to = historyUrl.searchParams.get('to') || undefined;

        try {
          const page = await historyStore.listExecutions({
            limit,
            offset,
            status,
            collection,
            from,
            to
          });
          send(200, {
            ...page,
            items: page.items.map(
              ({ requestResults, ...summary }) => summary
            )
          });
        } catch (error) {
          const statusCode = error instanceof HistoryStoreError
            ? error.status
            : 500;
          send(statusCode, {
            error: error instanceof Error
              ? error.message
              : 'No se pudo leer el historial.'
          });
        }
        return;
      }

      const historyMatch = historyUrl.pathname.match(
        /^\/api\/postman\/history\/([0-9a-f-]{36})(?:\/(analyze))?$/
      );
      if (!historyMatch) {
        request.resume();
        send(404, { error: 'No encontramos esa ejecución.' });
        return;
      }

      const [, executionId, action] = historyMatch;
      if (action === 'analyze') {
        request.resume();
        if (request.method !== 'POST') {
          response.setHeader('Allow', 'POST');
          send(405, { error: 'Método HTTP no permitido.' });
          return;
        }
        if (
          request.headers['x-testpilot-action'] !==
            'postman-history-analyze' ||
          Number(request.headers['content-length'] || 0) !== 0 ||
          request.headers['transfer-encoding']
        ) {
          send(403, { error: 'Solicitud no autorizada.' });
          return;
        }
        if (inFlight) {
          send(429, {
            error: 'Ollama ya está atendiendo otra solicitud.'
          });
          return;
        }

        inFlight = true;
        const analysisController = new AbortController();
        const abortAnalysis = () => {
          if (!response.writableEnded) analysisController.abort();
        };
        request.once('aborted', abortAnalysis);
        response.once('close', abortAnalysis);
        try {
          const record = await historyStore.getExecution(executionId);
          if (!record) {
            send(404, { error: 'No encontramos esa ejecución.' });
            return;
          }
          const analysis = await analyzePostmanFailure({
            record,
            model: await getActiveModel(),
            fetchImpl,
            signal: AbortSignal.any([
              analysisController.signal,
              AbortSignal.timeout(120000)
            ])
          });
          send(200, analysis);
        } catch (error) {
          if (error instanceof AppError) {
            send(error.status, { error: error.message });
          } else {
            send(500, {
              error: 'No se pudo analizar la ejecución.'
            });
          }
        } finally {
          request.off('aborted', abortAnalysis);
          response.off('close', abortAnalysis);
          inFlight = false;
        }
        return;
      }

      if (request.method === 'GET') {
        request.resume();
        try {
          const record = await historyStore.getExecution(executionId);
          if (!record) {
            send(404, { error: 'No encontramos esa ejecución.' });
            return;
          }
          send(200, record);
        } catch (error) {
          send(500, {
            error: error instanceof HistoryStoreError
              ? error.message
              : 'No se pudo leer el historial.'
          });
        }
        return;
      }

      if (request.method === 'DELETE') {
        request.resume();
        if (
          request.headers['x-testpilot-action'] !==
          'postman-history-delete'
        ) {
          send(403, { error: 'Solicitud no autorizada.' });
          return;
        }
        try {
          const deleted = await historyStore.deleteExecution(
            executionId
          );
          if (!deleted) {
            send(404, { error: 'No encontramos esa ejecución.' });
            return;
          }
          send(200, { deleted: true });
        } catch {
          send(500, {
            error: 'No se pudo eliminar la ejecución.'
          });
        }
        return;
      }

      request.resume();
      response.setHeader('Allow', 'GET, DELETE');
      send(405, { error: 'Método HTTP no permitido.' });
      return;
    }

    const qaRoot = '/api/qa/projects';
    const qaUrl = new URL(request.url || '/', 'http://127.0.0.1');
    const narrativeMatch = qaUrl.pathname.match(
      new RegExp(
        `^${qaRoot}/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/reports/narrative$`,
        'i'
      )
    );
    const documentMatch = qaUrl.pathname.match(
      new RegExp(
        `^${qaRoot}/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/(evidences|reports)(?:/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:/(submit|review|export)(?:/(md-package|json|csv|docx|md))?)?)?$`,
        'i'
      )
    );
    if (documentMatch || narrativeMatch) {
      const [, documentProjectId, documentResource, recordId, documentAction, format] =
        documentMatch ?? [];
      const projectId = narrativeMatch?.[1] ?? documentProjectId;
      const resource = narrativeMatch ? 'reports' : documentResource;
      const action = narrativeMatch ? 'narrative' : documentAction;
      const expectedAction = request.method === 'GET'
        ? 'qa-documents-read'
        : action === 'narrative'
          ? 'qa-report-narrative'
          : resource === 'evidences'
          ? 'qa-evidence-create'
          : action === 'submit'
            ? 'qa-report-submit'
            : action === 'review'
              ? 'qa-report-review'
              : 'qa-report-create';
      if (request.headers['x-testpilot-action'] !== expectedAction) {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }

      try {
        const project = await qaStore.getProject(projectId);
        if (!project) {
          request.resume();
          send(404, { error: 'No encontramos ese proyecto.' });
          return;
        }
        if (request.method !== 'GET' && project.state !== 'active') {
          request.resume();
          send(409, { error: 'No se pueden modificar documentos de un proyecto archivado.' });
          return;
        }

        if (request.method === 'GET' && resource === 'evidences') {
          if (!recordId) {
            request.resume();
            const documents = await qaDocumentStore.listProject(projectId);
            send(200, { evidences: documents.evidences });
            return;
          }
          const evidence = await qaDocumentStore.getEvidence(projectId, recordId);
          if (!evidence) {
            send(404, { error: 'No encontramos esa evidencia.' });
            return;
          }
          response.writeHead(200, {
            'Content-Type': evidence.metadata.mediaType,
            'Content-Length': evidence.bytes.length,
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(evidence.metadata.fileName)}`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store'
          });
          response.end(evidence.bytes);
          return;
        }

        if (request.method === 'GET' && resource === 'reports') {
          if (!recordId) {
            request.resume();
            const documents = await qaDocumentStore.listProject(projectId);
            send(200, { reports: documents.reports });
            return;
          }
          const report = await qaDocumentStore.getReport(projectId, recordId);
          if (!report) {
            send(404, { error: 'No encontramos ese informe.' });
            return;
          }
          if (action !== 'export') {
            request.resume();
            send(200, { report });
            return;
          }
          const exportSnapshot = {
            ...report.snapshot,
            report: {
              id: report.id,
              version: report.version,
              title: report.title,
              createdAt: report.createdAt,
              createdBy: report.createdBy,
              status: report.status,
              submittedAt: report.submittedAt,
              reviews: report.reviews
            },
            approval: {
              ...report.snapshot.approval,
              status: report.status,
              submittedAt: report.submittedAt,
              reviews: report.reviews
            }
          };
          const safeBaseName = `testpilot-qa-report-v${report.version}`;
          const loadSnapshotEvidence = async imageOnly => {
            const files = [];
            for (const item of exportSnapshot.evidences) {
              if (imageOnly &&
                  !['image/png', 'image/jpeg'].includes(item.mediaType)) {
                continue;
              }
              if (typeof item.id !== 'string' || item.id.length === 0) {
                throw new AppError(409, 'El snapshot no conserva un identificador de evidencia; genera una nueva versión para incluir archivos.');
              }
              const stored = await qaDocumentStore.getEvidence(projectId, item.id);
              if (
                !stored ||
                stored.metadata.sha256 !== item.sha256 ||
                stored.metadata.fileName !== item.fileName ||
                stored.metadata.mediaType !== item.mediaType
              ) {
                throw new AppError(409, 'Una evidencia del snapshot ya no coincide con su archivo local.');
              }
              files.push({
                id: item.id,
                fileName: item.fileName,
                mediaType: item.mediaType,
                bytes: stored.bytes
              });
            }
            return files;
          };
          if (format === 'json') {
            const body = Buffer.from(JSON.stringify({
              ...report,
              snapshot: exportSnapshot
            }, null, 2), 'utf8');
            response.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Length': body.length,
              'Content-Disposition': `attachment; filename="${safeBaseName}.json"`,
              'Cache-Control': 'no-store'
            });
            response.end(body);
            return;
          }
          if (format === 'csv') {
            const body = Buffer.from(toQaReportCsv(exportSnapshot), 'utf8');
            response.writeHead(200, {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Length': body.length,
              'Content-Disposition': `attachment; filename="${safeBaseName}.csv"`,
              'Cache-Control': 'no-store'
            });
            response.end(body);
            return;
          }
          if (format === 'docx') {
            const evidenceFiles = await loadSnapshotEvidence(true);
            const body = toQaReportDocx({
              ...report,
              snapshot: exportSnapshot
            }, evidenceFiles);
            response.writeHead(200, {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'Content-Length': body.length,
              'Content-Disposition': `attachment; filename="${safeBaseName}.docx"`,
              'Cache-Control': 'no-store'
            });
            response.end(body);
            return;
          }
          if (format === 'md') {
            const body = Buffer.from(toQaReportMarkdown(exportSnapshot), 'utf8');
            response.writeHead(200, {
              'Content-Type': 'text/markdown; charset=utf-8',
              'Content-Length': body.length,
              'Content-Disposition': `attachment; filename="${safeBaseName}.md"`,
              'Cache-Control': 'no-store'
            });
            response.end(body);
            return;
          }
          if (format === 'md-package') {
            const evidenceFiles = await loadSnapshotEvidence(false);
            const body = toQaReportMarkdownPackage(exportSnapshot, evidenceFiles);
            response.writeHead(200, {
              'Content-Type': 'application/zip',
              'Content-Length': body.length,
              'Content-Disposition': `attachment; filename="${safeBaseName}-markdown.zip"`,
              'Cache-Control': 'no-store'
            });
            response.end(body);
            return;
          }
          send(404, { error: 'No encontramos el formato solicitado.' });
          return;
        }

        if (
          request.method === 'POST' &&
          resource === 'reports' &&
          action === 'narrative'
        ) {
          if (Number(request.headers['content-length'] || 0) !== 0 ||
              request.headers['transfer-encoding']) {
            request.resume();
            send(400, { error: 'La propuesta de narrativa no admite datos del cliente.' });
            return;
          }
          const domainData = await qaDomainStore.readProject(projectId);
          const documents = await qaDocumentStore.listProject(projectId);
          const historyRecords = await Promise.all(
            domainData.apiRunLinks.map(link =>
              historyStore.getExecution(link.historyExecutionId)
            )
          );
          const snapshot = createQaReportSnapshot({
            project,
            domainData,
            historyRecords,
            evidences: documents.evidences,
            createdBy: project.qaLead || 'QA',
            exclusions: [],
            conclusion: 'Propuesta pendiente de revisión humana.'
          });
          if (inFlight) {
            send(429, { error: 'Ollama ya esta atendiendo otra solicitud.' });
            return;
          }
          inFlight = true;
          try {
            const proposal = await generateQaNarrative({
              snapshot,
              model: await getActiveModel(),
              fetchImpl,
              signal: AbortSignal.timeout(timeoutMs)
            });
            send(200, proposal);
          } finally {
            inFlight = false;
          }
          return;
        }

        if (request.method === 'POST' && resource === 'evidences' && !recordId) {
          const fileName = request.headers['x-testpilot-evidence-filename'];
          let decodedFileName = '';
          try {
            decodedFileName = typeof fileName === 'string'
              ? decodeURIComponent(fileName)
              : '';
          } catch {
            throw new AppError(400, 'El nombre de archivo no es válido.');
          }
          const domainData = await qaDomainStore.readProject(projectId);
          const entityCollections = {
            requirement: domainData.requirements,
            testCase: domainData.testCases,
            manualExecution: domainData.manualExecutions,
            defect: domainData.defects,
            apiRun: domainData.apiRunLinks
          };
          const entityType = request.headers['x-testpilot-evidence-entity-type'];
          const entityId = request.headers['x-testpilot-evidence-entity-id'];
          const uploadedBy = request.headers['x-testpilot-evidence-uploader'];
          let decodedUploader = '';
          try {
            decodedUploader = typeof uploadedBy === 'string'
              ? decodeURIComponent(uploadedBy)
              : '';
          } catch {
            throw new AppError(400, 'El responsable de carga no es válido.');
          }
          const validEntityIds = typeof entityType === 'string' &&
            Array.isArray(entityCollections[entityType])
            ? entityCollections[entityType].map(item => item.id)
            : [];
          const bytes = await readEvidenceBody(request);
          const evidence = await qaDocumentStore.addEvidence(projectId, {
            entityType,
            entityId,
            fileName: decodedFileName,
            mediaType: (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
            uploadedBy: decodedUploader,
          }, bytes, validEntityIds);
          send(201, { evidence });
          return;
        }

        if (request.method === 'POST' && resource === 'reports' && !recordId) {
          const body = await readQaBody(request);
          const requiredKeys = ['title', 'createdBy', 'exclusions', 'conclusion'];
          const allowedKeys = [...requiredKeys, 'recommendations'];
          if (
            !body ||
            typeof body !== 'object' ||
            Array.isArray(body) ||
            requiredKeys.some(key => !Object.hasOwn(body, key)) ||
            Object.keys(body).some(key => !allowedKeys.includes(key)) ||
            (body.recommendations !== undefined && !Array.isArray(body.recommendations))
          ) {
            send(400, { error: 'Los datos del informe no cumplen el esquema esperado.' });
            return;
          }
          const domainData = await qaDomainStore.readProject(projectId);
          const documents = await qaDocumentStore.listProject(projectId);
          const historyRecords = await Promise.all(
            domainData.apiRunLinks.map(link =>
              historyStore.getExecution(link.historyExecutionId)
            )
          );
          const snapshot = createQaReportSnapshot({
            project,
            domainData,
            historyRecords,
            evidences: documents.evidences,
            createdBy: body.createdBy,
            exclusions: body.exclusions,
            conclusion: body.conclusion,
            recommendations: body.recommendations ?? []
          });
          const report = await qaDocumentStore.createReport(projectId, {
            title: body.title,
            createdBy: body.createdBy,
            snapshot
          });
          send(201, { report });
          return;
        }

        if (
          request.method === 'POST' &&
          resource === 'reports' &&
          recordId &&
          action === 'submit'
        ) {
          if (Number(request.headers['content-length'] || 0) !== 0 ||
              request.headers['transfer-encoding']) {
            request.resume();
            send(400, { error: 'El envío a revisión no admite datos.' });
            return;
          }
          const report = await qaDocumentStore.submitReport(projectId, recordId);
          if (!report) {
            send(404, { error: 'No encontramos ese informe.' });
          } else {
            send(200, { report });
          }
          return;
        }

        if (
          request.method === 'POST' &&
          resource === 'reports' &&
          recordId &&
          action === 'review'
        ) {
          const body = await readQaBody(request);
          const result = await qaDocumentStore.reviewReport(projectId, recordId, body);
          if (!result) {
            send(404, { error: 'No encontramos ese informe.' });
          } else {
            send(200, result);
          }
          return;
        }

        request.resume();
        response.setHeader('Allow', 'GET, POST');
        send(405, { error: 'Método HTTP no permitido.' });
      } catch (error) {
        const statusCode = error instanceof QaDocumentStoreError ||
          error instanceof QaDomainStoreError ||
          error instanceof QaStoreError ||
          error instanceof HistoryStoreError ||
          error instanceof AppError
          ? error.status
          : 500;
        send(statusCode, {
          error: error instanceof Error
            ? error.message
            : 'No se pudo completar la operación documental.'
        });
      }
      return;
    }

    const apiDefectDraftMatch = qaUrl.pathname.match(
      new RegExp(
        `^${qaRoot}/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/api-runs/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/defect-draft$`,
        'i'
      )
    );
    if (apiDefectDraftMatch) {
      const [, projectId, apiRunId] = apiDefectDraftMatch;
      if (request.method !== 'POST') {
        request.resume();
        response.setHeader('Allow', 'POST');
        send(405, { error: 'Método HTTP no permitido.' });
        return;
      }
      if (request.headers['x-testpilot-action'] !== 'qa-api-defect-draft') {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }
      if (inFlight) {
        request.resume();
        send(429, { error: 'Ollama ya está atendiendo otra solicitud.' });
        return;
      }
      inFlight = true;
      const analysisController = new AbortController();
      const abortAnalysis = () => {
        if (!response.writableEnded) analysisController.abort();
      };
      request.once('aborted', abortAnalysis);
      response.once('close', abortAnalysis);
      try {
        const project = await qaStore.getProject(projectId);
        if (!project) {
          send(404, { error: 'No encontramos ese proyecto.' });
          return;
        }
        if (project.state !== 'active') {
          send(409, { error: 'No se pueden preparar defectos en un proyecto archivado.' });
          return;
        }
        const body = await readQaBody(request);
        if (
          !body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          Object.keys(body).length !== 1 ||
          !Number.isSafeInteger(body.requestIndex) ||
          body.requestIndex < 0 ||
          body.requestIndex >= 20
        ) {
          send(400, { error: 'Indica el índice de una solicitud fallida.' });
          return;
        }
        const domain = await qaDomainStore.readProject(projectId);
        const link = domain.apiRunLinks.find(item => item.id === apiRunId);
        if (!link) {
          send(404, { error: 'No encontramos el vínculo de ejecución Postman.' });
          return;
        }
        const mapping = (link.requestMappings ?? []).find(item =>
          item.requestIndex === body.requestIndex
        );
        if (!mapping) {
          send(409, { error: 'La solicitud no tiene una asociación explícita a casos.' });
          return;
        }
        const history = await historyStore.getExecution(link.historyExecutionId);
        const requestResult = history?.requestResults?.[body.requestIndex];
        if (!requestResult) {
          send(404, { error: 'No encontramos el resultado individual de esa solicitud.' });
          return;
        }
        if (!['assertion-failed', 'transport-error', 'error'].includes(requestResult.status)) {
          send(409, { error: 'Solo se pueden preparar borradores para solicitudes fallidas.' });
          return;
        }
        const testCases = mapping.testCaseIds.map(id =>
          domain.testCases.find(item => item.id === id)
        );
        if (testCases.some(item => !item)) {
          send(409, { error: 'Un caso asociado ya no está disponible en este proyecto.' });
          return;
        }
        const documents = await qaDocumentStore.listProject(projectId);
        const evidence = documents.evidences
          .filter(item => item.entityType === 'apiRun' && item.entityId === link.id)
          .map(item => ({
            id: item.id,
            fileName: item.fileName,
            mediaType: item.mediaType,
            sha256: item.sha256
          }));
        const possibleDuplicates = domain.defects
          .filter(defect => defect.testCaseIds.some(id => mapping.testCaseIds.includes(id)))
          .map(defect => ({ key: defect.key, title: defect.title, status: defect.status }));
        const proposal = await generateQaDefectDraft({
          request: requestResult,
          testCases,
          model: await getActiveModel(),
          fetchImpl,
          signal: AbortSignal.any([
            analysisController.signal,
            AbortSignal.timeout(120000)
          ])
        });
        send(200, {
          ...proposal,
          apiRunId: link.id,
          requestIndex: body.requestIndex,
          testCaseIds: mapping.testCaseIds,
          requirementIds: [...new Set(testCases.flatMap(item => item.requirementIds))],
          evidence,
          possibleDuplicates
        });
      } catch (error) {
        const knownError = error instanceof AppError ||
          error instanceof QaDomainStoreError ||
          error instanceof QaDocumentStoreError ||
          error instanceof QaStoreError ||
          error instanceof HistoryStoreError;
        if (!knownError) {
          console.error(
            'TestPilot no pudo preparar el borrador de defecto:',
            error instanceof Error ? error.message : 'Error desconocido.'
          );
        }
        send(knownError ? error.status : 500, {
          error: knownError
            ? error.message
            : 'No se pudo preparar el borrador del defecto.'
        });
      } finally {
        request.off('aborted', abortAnalysis);
        response.off('close', abortAnalysis);
        inFlight = false;
      }
      return;
    }

    const domainMatch = qaUrl.pathname.match(
      new RegExp(
        `^${qaRoot}/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/(requirements|cases|defects|traceability|dashboard|api-runs|manual-executions|api-automations)(?:/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:/(executions|execute))?)?$`,
        'i'
      )
    );
    if (domainMatch) {
      const [, projectId, resource, recordId, subAction] = domainMatch;
      const isManualExecutionRoute =
        resource === 'cases' && Boolean(recordId) && subAction === 'executions';
      const isApiAutomationExecutionRoute =
        resource === 'api-automations' && Boolean(recordId) && subAction === 'execute';
      const expectedAction = request.method === 'GET'
        ? 'qa-domain-read'
        : request.method === 'PATCH'
          ? 'qa-domain-update'
          : isManualExecutionRoute
            ? 'qa-manual-execution-create'
            : isApiAutomationExecutionRoute
              ? 'qa-api-automation-execute'
            : resource === 'api-runs'
              ? 'qa-api-run-link'
              : resource === 'api-automations'
                ? 'qa-api-automation-create'
              : `qa-${resource}-create`;
      if (request.headers['x-testpilot-action'] !== expectedAction) {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }

      try {
        const project = await qaStore.getProject(projectId);
        if (!project) {
          request.resume();
          send(404, { error: 'No encontramos ese proyecto.' });
          return;
        }
        if (request.method !== 'GET' && project.state !== 'active') {
          request.resume();
          send(409, { error: 'No se pueden modificar registros de un proyecto archivado.' });
          return;
        }

        if (request.method === 'GET') {
          request.resume();
          const data = await qaDomainStore.readProject(projectId);
          if (isManualExecutionRoute) {
            if (!data.testCases.some(item => item.id === recordId)) {
              send(404, { error: 'No encontramos ese caso de prueba.' });
              return;
            }
            send(200, {
              executions: data.manualExecutions.filter(item => item.testCaseId === recordId)
            });
            return;
          }
          if (recordId) {
            const collectionName = resource === 'cases'
              ? 'testCases'
              : resource === 'api-runs'
                ? 'apiRunLinks'
                : resource === 'api-automations'
                  ? 'apiAutomations'
                : resource;
            const item = data[collectionName]?.find(candidate => candidate.id === recordId);
            send(item ? 200 : 404, item ? { record: item } : { error: 'No encontramos ese registro QA.' });
            return;
          }
          if (resource === 'dashboard') {
            const latestByCase = new Map();
            for (const execution of data.manualExecutions) {
              const previous = latestByCase.get(execution.testCaseId);
              if (!previous || execution.executedAt > previous.executedAt) {
                latestByCase.set(execution.testCaseId, execution);
              }
            }
            const activeCases = data.testCases.filter(item => item.status === 'active');
            const executedCases = activeCases.filter(item => latestByCase.has(item.id));
            const openDefects = data.defects.filter(item =>
              !['closed', 'rejected'].includes(item.status)
            );
            send(200, {
              projectId,
              requirements: data.requirements.length,
              approvedRequirements: data.requirements.filter(item => item.status === 'approved').length,
              activeCases: activeCases.length,
              coveredRequirements: new Set(activeCases.flatMap(item => item.requirementIds)).size,
              executedCases: executedCases.length,
              pendingCases: activeCases.length - executedCases.length,
              passedCases: executedCases.filter(item =>
                latestByCase.get(item.id).outcome === 'passed'
              ).length,
              failedCases: executedCases.filter(item =>
                latestByCase.get(item.id).outcome === 'failed'
              ).length,
              blockedCases: executedCases.filter(item =>
                latestByCase.get(item.id).outcome === 'blocked'
              ).length,
              openDefects: openDefects.length,
              apiRunLinks: data.apiRunLinks.length
            });
            return;
          }
          if (resource === 'traceability') {
            send(200, {
              requirements: data.requirements.map(requirement => ({
                requirement,
                testCases: data.testCases.filter(item =>
                  item.requirementIds.includes(requirement.id)
                ),
                defects: data.defects.filter(item =>
                  item.requirementIds.includes(requirement.id)
                )
              })),
              unlinkedCases: data.testCases.filter(item => item.requirementIds.length === 0)
            });
            return;
          }
          if (resource === 'api-runs') {
            const apiRuns = await Promise.all(
              data.apiRunLinks.map(async link => {
              const execution = await historyStore.getExecution(
                link.historyExecutionId
              );
              return {
                ...link,
                collectionName: execution?.collectionName ?? null,
                executedAt: execution?.executedAt ?? null
              };
              })
            );
            send(200, { 'api-runs': apiRuns });
            return;
          }
          if (resource === 'api-automations') {
            send(200, { 'api-automations': data.apiAutomations });
            return;
          }
          const collectionName = resource === 'cases'
            ? 'testCases'
            : resource === 'manual-executions'
                ? 'manualExecutions'
              : resource;
          const responseKey = resource === 'manual-executions'
            ? 'manualExecutions'
            : resource;
          send(200, { [responseKey]: data[collectionName] });
          return;
        }

        if (
          request.method !== 'POST' &&
          request.method !== 'PATCH'
        ) {
          request.resume();
          response.setHeader('Allow', 'GET, POST, PATCH');
          send(405, { error: 'Método HTTP no permitido.' });
          return;
        }
        const body = isApiAutomationExecutionRoute
          ? {}
          : await readQaBody(request);
        if (isApiAutomationExecutionRoute) {
          request.resume();
          if (request.method !== 'POST') {
            response.setHeader('Allow', 'POST');
            send(405, { error: 'Usa POST para ejecutar la configuración autorizada.' });
            return;
          }
          if (postmanInFlight) {
            send(429, { error: 'Ya existe una ejecución Postman activa.' });
            return;
          }
          postmanInFlight = true;
          try {
            send(200, await executeApiAutomation(projectId, recordId));
          } catch (error) {
            const statusCode = error instanceof QaDomainStoreError ||
              error instanceof QaStoreError ||
              error instanceof HistoryStoreError ||
              error instanceof AppError
              ? error.status
              : 502;
            send(statusCode, {
              error: error instanceof Error
                ? error.message
                : 'No se pudo completar la ejecución automatizada.'
            });
          } finally {
            postmanInFlight = false;
          }
          return;
        }
        if (isManualExecutionRoute && request.method === 'POST') {
          const execution = await qaDomainStore.createManualExecution(
            projectId,
            recordId,
            body
          );
          if (!execution) {
            send(404, { error: 'No encontramos ese caso de prueba.' });
          } else {
            send(201, { execution });
          }
          return;
        }
        if (resource === 'api-runs' && request.method === 'POST') {
          if (
            !body ||
            typeof body !== 'object' ||
            Array.isArray(body) ||
            typeof body.historyExecutionId !== 'string'
          ) {
            send(400, { error: 'Incluye el identificador de la ejecución Postman.' });
            return;
          }
          const historyRecord = await historyStore.getExecution(body.historyExecutionId);
          if (!historyRecord) {
            send(404, { error: 'No encontramos esa ejecución Postman.' });
            return;
          }
          if (body.requestMappings !== undefined) {
            if (
              !Array.isArray(body.requestMappings) ||
              body.requestMappings.length < 1 ||
              !Array.isArray(historyRecord.requestResults)
            ) {
              send(400, { error: 'Incluye asociaciones explícitas por solicitud.' });
              return;
            }
            const requestIndexes = new Set();
            const mappedCaseIds = new Set();
            const mappingsMatchRun = body.requestMappings.every(mapping => {
              if (
                !mapping ||
                typeof mapping !== 'object' ||
                !Number.isSafeInteger(mapping.requestIndex) ||
                mapping.requestIndex < 0 ||
                mapping.requestIndex >= historyRecord.requestResults.length ||
                requestIndexes.has(mapping.requestIndex) ||
                mapping.fingerprint !== historyRecord.requestResults[mapping.requestIndex].fingerprint ||
                !Array.isArray(mapping.testCaseIds) ||
                mapping.testCaseIds.length < 1 ||
                mapping.testCaseIds.some(id => typeof id !== 'string')
              ) {
                return false;
              }
              requestIndexes.add(mapping.requestIndex);
              mapping.testCaseIds.forEach(id => mappedCaseIds.add(id));
              return true;
            });
            if (
              !mappingsMatchRun ||
              !Array.isArray(body.testCaseIds) ||
              mappedCaseIds.size !== body.testCaseIds.length ||
              body.testCaseIds.some(id => !mappedCaseIds.has(id))
            ) {
              send(400, { error: 'Las asociaciones no coinciden con las solicitudes ejecutadas.' });
              return;
            }
          }
          const link = await qaDomainStore.createApiRunLink(projectId, body);
          send(201, { link });
          return;
        }
        if (
          resource === 'api-automations' &&
          request.method === 'POST' &&
          !recordId
        ) {
          if (
            !body ||
            typeof body !== 'object' ||
            Array.isArray(body) ||
            Object.keys(body).length !== 2 ||
            !Object.hasOwn(body, 'name') ||
            !Array.isArray(body.requests) ||
            body.requests.length < 1 ||
            body.requests.length > 20 ||
            !body.requests.every(item =>
              item &&
              typeof item === 'object' &&
              typeof item.name === 'string' &&
              typeof item.url === 'string' &&
              Array.isArray(item.testCaseIds)
            )
          ) {
            send(400, { error: 'La configuración de automatización no cumple el esquema esperado.' });
            return;
          }
          const content = JSON.stringify({
            info: {
              name: body.name,
              schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
            },
            item: body.requests.map(item => ({
              name: item.name,
              request: { method: 'GET', url: item.url }
            }))
          });
          let collection;
          try {
            collection = validateImportedCollection(content, postmanAllowedUrls);
          } catch {
            throw new AppError(400, 'La colección contiene solicitudes no autorizadas o inválidas.');
          }
          const automation = await qaDomainStore.createApiAutomation(projectId, {
            name: collection.info.name,
            requests: collection.item.map((item, index) => ({
              name: item.name.replace(/^\d+\.\s/, ''),
              url: item.request.url,
              testCaseIds: body.requests[index].testCaseIds
            }))
          });
          send(201, { automation });
          return;
        }
        if (request.method === 'PATCH' && recordId) {
          const update = resource === 'requirements'
            ? qaDomainStore.updateRequirement(projectId, recordId, body)
            : resource === 'cases'
              ? qaDomainStore.updateTestCase(projectId, recordId, body)
              : resource === 'defects'
                ? qaDomainStore.updateDefect(projectId, recordId, body)
                : null;
          if (!update) {
            send(405, { error: 'Esta operación no está disponible.' });
            return;
          }
          const record = await update;
          if (!record) {
            send(404, { error: 'No encontramos ese registro QA.' });
          } else {
            send(200, { record });
          }
          return;
        }
        if (request.method !== 'POST' || recordId) {
          send(405, { error: 'Método HTTP no permitido.' });
          return;
        }
        const create = resource === 'requirements'
          ? qaDomainStore.createRequirement(projectId, body)
          : resource === 'cases'
            ? qaDomainStore.createTestCase(projectId, body)
            : resource === 'defects'
              ? qaDomainStore.createDefect(projectId, body)
              : null;
        if (!create) {
          send(405, { error: 'Esta operación no está disponible.' });
          return;
        }
        send(201, { record: await create });
      } catch (error) {
        const statusCode = error instanceof QaDomainStoreError ||
          error instanceof QaStoreError ||
          error instanceof HistoryStoreError ||
          error instanceof AppError
          ? error.status
          : 500;
        send(statusCode, {
          error: error instanceof Error
            ? error.message
            : 'No se pudo completar la operación QA.'
        });
      }
      return;
    }

    if (
      qaUrl.pathname === qaRoot ||
      qaUrl.pathname.startsWith(`${qaRoot}/`)
    ) {
      const projectIdPattern =
        '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
      const match = qaUrl.pathname.match(
        new RegExp(`^${qaRoot}(?:/(${projectIdPattern})(?:/(archive))?)?$`, 'i')
      );
      if (!match) {
        request.resume();
        send(404, { error: 'No encontramos ese proyecto.' });
        return;
      }

      const [, projectId, action] = match;
      const expectedAction = request.method === 'GET'
        ? 'qa-project-read'
        : action === 'archive'
          ? 'qa-project-archive'
          : projectId
            ? 'qa-project-update'
            : 'qa-project-create';
      if (request.headers['x-testpilot-action'] !== expectedAction) {
        request.resume();
        send(403, { error: 'Solicitud no autorizada.' });
        return;
      }

      try {
        if (request.method === 'GET') {
          request.resume();
          const project = projectId
            ? await qaStore.getProject(projectId)
            : await qaStore.listProjects();
          if (projectId && !project) {
            send(404, { error: 'No encontramos ese proyecto.' });
          } else {
            send(200, { projects: projectId ? undefined : project, project: projectId ? project : undefined });
          }
          return;
        }

        if (action === 'archive') {
          if (request.method !== 'POST') {
            request.resume();
            response.setHeader('Allow', 'POST');
            send(405, { error: 'Método HTTP no permitido.' });
            return;
          }
          if (
            Number(request.headers['content-length'] || 0) !== 0 ||
            request.headers['transfer-encoding']
          ) {
            request.resume();
            send(400, { error: 'La acción de archivo no admite datos.' });
            return;
          }
          const project = await qaStore.archiveProject(projectId);
          if (!project) {
            send(404, { error: 'No encontramos ese proyecto.' });
          } else {
            send(200, { project });
          }
          return;
        }

        if (request.method !== 'POST' && request.method !== 'PATCH') {
          request.resume();
          response.setHeader('Allow', projectId ? 'GET, PATCH' : 'GET, POST');
          send(405, { error: 'Método HTTP no permitido.' });
          return;
        }
        if ((projectId && request.method !== 'PATCH') ||
            (!projectId && request.method !== 'POST')) {
          request.resume();
          send(405, { error: 'Método HTTP no permitido.' });
          return;
        }
        const body = await readQaBody(request);
        const project = projectId
          ? await qaStore.updateProject(projectId, body)
          : await qaStore.createProject(body);
        if (!project) {
          send(404, { error: 'No encontramos ese proyecto.' });
          return;
        }
        send(projectId ? 200 : 201, { project });
      } catch (error) {
        const statusCode = error instanceof QaStoreError || error instanceof AppError
          ? error.status
          : 500;
        send(statusCode, {
          error: error instanceof Error
            ? error.message
            : 'No se pudo completar la operación del proyecto.'
        });
      }
      return;
    }

    if (await serveStatic(request, response, {
      directory: staticDirectory
    })) return;
    if (request.url !== '/api/generate') {request.resume();send(404,{error:'No encontramos lo que buscas.'});return;}
    if (request.method !== 'POST') {request.resume();response.setHeader('Allow','POST');send(405,{error:'Usa el botón Generar con IA de la aplicación.'});return;}
    let timeout;
    let acquired = false;
    const streamProgress = request.headers.accept === 'application/x-ndjson';
    const writeStreamEvent = (type, payload) => {
      if (!streamProgress || response.destroyed || response.writableEnded) return;
      if (!response.headersSent) {
        response.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        response.writeHead(200);
      }
      response.write(`${JSON.stringify({ type, ...payload })}\n`);
    };
    const controller = new AbortController();
    const abort = () => { if (!response.writableEnded) controller.abort(); };
    try {
      const { requirements, profile } = await readBody(request);
      attempts = attempts.filter(timestamp=>now()-timestamp<3600000);
      if (inFlight || attempts.length>=hourlyLimit) {
        response.setHeader('Retry-After',inFlight?'5':String(Math.max(1,Math.ceil((attempts[0]+3600000-now())/1000))));
        throw new AppError(429,inFlight?'Espera a que termine la generación actual.':'Alcanzaste el límite local de 20 generaciones por hora. Inténtalo más tarde.');
      }
      inFlight=true;acquired=true;attempts.push(now());
      response.on('close',abort);
      timeout=setTimeout(
        () => controller.abort(new DOMException('Generation timed out.', 'TimeoutError')),
        totalTimeoutMs
      );
      request.once('aborted', abort);
      const generated = await generateOllamaPlan({
        requirements,
        profile,
        model: await getActiveModel(),
        fetchImpl,
        signal: controller.signal,
        batchTimeoutMs,
        totalTimeoutMs,
        onProgress: event => writeStreamEvent('progress', event)
      });
      if (streamProgress) {
        writeStreamEvent('result', { result: generated });
        response.end();
      } else {
        send(200, generated);
      }
    } catch (error) {
      const errorMessage = error instanceof AppError
        ? error.message
        : 'No pudimos generar el plan. Tus datos anteriores se conservan.';
      if (streamProgress && response.headersSent) {
        writeStreamEvent('error', { error: errorMessage });
        response.end();
      } else {
        send(error instanceof AppError ? error.status : 500, { error: errorMessage });
      }
    } finally {
      clearTimeout(timeout);
      request.off('aborted', abort);
      response.off('close',abort);
      if(acquired)inFlight=false;
    }
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {loadEnvFile();} catch (error) {if(error.code!=='ENOENT')throw error;}
  const port = Number(process.env.PORT || 3001);
  let postmanAllowedUrls;

  try {
    postmanAllowedUrls = parsePostmanAllowedUrls(
      process.env.TESTPILOT_POSTMAN_ALLOWED_URLS,
      port
    );
  } catch (error) {
    console.error(
      `Configuración Postman inválida: ${error.message}`
    );
    process.exit(1);
  }

  createApi({
    apiPort: port,
    postmanAllowedUrls,
    ...getGenerationTimeouts(process.env)
  }).listen(port, '127.0.0.1', () => console.log(`TestPilot API: http://127.0.0.1:${port}`));
}
