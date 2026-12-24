import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateOllamaPlan, listOllamaModels } from '../server/ollama.mjs';
import { generationProfiles } from '../shared/generation-profiles.mjs';

const output = process.argv[2];
if (!output) throw new Error('Indica un directorio nuevo para los resultados.');
const requested = process.argv.slice(3);
if (requested.some(id => !generationProfiles.some(profile => profile.id === id))) {
  throw new Error('Perfil desconocido.');
}
const profiles = generationProfiles.filter(p => !requested.length || requested.includes(p.id));
const catalog = await listOllamaModels();
for (const p of profiles) {
  if (!catalog.models.some(m => m.name === p.model)) throw new Error('Falta ' + p.model);
}
mkdirSync(output);
for (const profile of profiles) {
  for (const fixture of ['prestamos', 'expedientes']) {
    const url = new URL('../docs/fixtures/profiles/' + fixture + '.txt', import.meta.url);
    const requirements = readFileSync(url, 'utf8').replaceAll('\r\n', '\n').trim();
    const key = profile.id + '-' + fixture;
    const row = {
      profile: profile.id, model: profile.model, fixture, requirements,
      length: requirements.length, started: new Date(), calls: []
    };
    console.log('Inicio', key, row.length);
    const started = performance.now();
    try {
      row.plan = await generateOllamaPlan({
        requirements, profile: profile.id,
        fetchImpl: async (endpoint, options) => {
          const response = await fetch(endpoint, options);
          if (options.method === 'POST') {
            const reply = await response.clone().json();
            const request = JSON.parse(options.body);
            writeFileSync(join(output, key + '-call-' + (row.calls.length + 1) + '.json'),
              JSON.stringify({ request, reply }), { flag: 'wx' });
            const { model, done_reason, prompt_eval_count, eval_count, load_duration } = reply;
            row.calls.push({ model, done_reason, prompt_eval_count, eval_count, load_duration,
              ids: JSON.parse(request.messages[1].content).criteria.map(item => item.id) });
          }
          return response;
        }
      });
    } catch (error) {
      row.error = { code: error.code, message: error.message, status: error.status };
      process.exitCode = 1;
    }
    row.elapsedMs = Math.round(performance.now() - started);
    writeFileSync(join(output, key + '.json'), JSON.stringify(row, null, 2), { flag: 'wx' });
    console.log('Fin', key, row.elapsedMs, row.plan?.coverage.coveredCriteria, row.error);
  }
}
