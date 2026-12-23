// Run explicitly with Node and a new output directory. Only these synthetic inputs are used.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateOllamaPlan, listOllamaModels } from '../server/ollama.mjs';
import { OLLAMA_BASE_URL } from '../shared/ai-config.mjs';

const scenarios = {
  A: 'Reservas de plazas:\n- Se confirma una reserva de 1 plaza.\n- Se confirma una reserva de 5 plazas.\n- Se rechaza una reserva de 6 plazas sin descontar plazas disponibles.',
  B: 'Acceso a informes:\n- Con sesión activa, la persona propietaria puede descargar su informe privado.\n- Con sesión activa, otra persona no puede descargar ese informe privado.\n- Con sesión vencida, la persona propietaria tampoco puede descargar su informe privado.',
  C: 'Edición de perfil:\n- Al guardar un alias de exactamente 8 caracteres se conserva el nuevo alias.\n- Al guardar un alias de 9 caracteres se rechaza el cambio y se mantiene el alias anterior.\n- Al dejar el alias vacío se rechaza el cambio y se mantiene el alias anterior.',
  D: 'Se plantea incorporar una función de promociones. Todavía no se han definido su comportamiento, condiciones de aplicación ni resultados esperados.'
};
const models = ['qwen3:4b', 'nemotron-3-nano:4b', 'qwen3:4b-instruct-2507-q4_K_M', 'qwen3.5:4b'];
const output = process.argv[2];
if (!output) throw new Error('Indica un directorio de salida nuevo.');
const api = async path => {
  const response = await fetch(OLLAMA_BASE_URL + '/api/' + path, {
    signal: AbortSignal.timeout(10000), redirect: 'error'
  });
  if (!response.ok) throw new Error('No se pudo consultar Ollama local.');
  return response.json();
};

const { version } = await api('version');
const catalog = await listOllamaModels();
const tags = await api('tags');
for (const name of models) {
  if (!catalog.models.some(m => m.name === name)) throw new Error('Falta el modelo ' + name);
}
mkdirSync(output);
for (const [index, model] of models.entries()) {
  const { digest, size } = tags.models.find(m => m.name === model);
  for (const [id, requirements] of Object.entries(scenarios)) {
    const targetCaseCount = id === 'D' ? null : 3;
    const record = {
      id, model, digest, bytes: size, version, requirements, targetCaseCount,
      started: new Date(), calls: []
    };
    console.log('Inicio', model, id);
    const started = performance.now();
    try {
      record.plan = await generateOllamaPlan({
        model, requirements, targetCaseCount,
        fetchImpl: async (url, options) => {
          const response = await fetch(url, options);
          const reply = await response.clone().json();
          const { load_duration, eval_duration, eval_count, prompt_eval_count, done_reason } = reply;
          record.calls.push({
            model: reply.model, load_duration, eval_duration, eval_count, prompt_eval_count,
            done_reason, http: response.status, request: JSON.parse(options.body), reply
          });
          return response;
        }
      });
    } catch (error) {
      record.error = { status: error.status, code: error.code, message: error.message };
      process.exitCode = 1;
    }
    record.elapsedMs = Math.round(performance.now() - started);
    try {
      const m = (await api('ps')).models.find(item => item.digest === digest);
      if (m) record.memory = { size: m.size, vram: m.size_vram, context: m.context_length };
    } catch {
      console.warn('Medición de memoria no disponible.');
    }
    writeFileSync(join(output, index + id + '.json'), JSON.stringify(record, null, 2), { flag: 'wx' });
    console.log('Fin', model, id, record.elapsedMs, record.plan?.coverage.coveredCriteria ?? record.error.code);
  }
}
