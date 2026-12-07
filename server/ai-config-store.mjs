import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  AI_PROVIDER_OLLAMA,
  DEFAULT_AI_MODEL,
  normalizeAiModel
} from '../shared/ai-config.mjs';

const CONFIG_SCHEMA_VERSION = 1;

function defaultFilePath() {
  const dataDirectory = process.env.TESTPILOT_DATA_DIR ||
    (process.platform === 'win32' && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'TestPilotAI')
      : join(homedir(), '.testpilot-ai'));
  return join(resolve(dataDirectory), 'ai-config.json');
}

function validateConfig(value, fallbackModel) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.schemaVersion !== CONFIG_SCHEMA_VERSION ||
    value.provider !== AI_PROVIDER_OLLAMA
  ) {
    throw new Error('La configuración local de IA no cumple el esquema.');
  }
  const model = normalizeAiModel(value.model);
  if (!model) throw new Error('El modelo local configurado no es válido.');
  return { provider: AI_PROVIDER_OLLAMA, model: model || fallbackModel };
}

export class AiConfigStore {
  constructor({ filePath = defaultFilePath(), defaultModel = DEFAULT_AI_MODEL } = {}) {
    this.filePath = resolve(filePath);
    this.defaultModel = normalizeAiModel(defaultModel) || DEFAULT_AI_MODEL;
  }

  async load() {
    try {
      const content = await readFile(this.filePath, 'utf8');
      return validateConfig(JSON.parse(content), this.defaultModel);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return { provider: AI_PROVIDER_OLLAMA, model: this.defaultModel };
      }
      throw error;
    }
  }

  async save({ provider = AI_PROVIDER_OLLAMA, model }) {
    const normalizedModel = normalizeAiModel(model);
    if (provider !== AI_PROVIDER_OLLAMA || !normalizedModel) {
      throw new Error('La configuración del proveedor local no es válida.');
    }
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    const payload = JSON.stringify({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      provider: AI_PROVIDER_OLLAMA,
      model: normalizedModel
    });
    try {
      await writeFile(temporaryPath, payload, { encoding: 'utf8', mode: 0o600 });
      await rename(temporaryPath, this.filePath);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => {});
      throw error;
    }
    return { provider: AI_PROVIDER_OLLAMA, model: normalizedModel };
  }
}
