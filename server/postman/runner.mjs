
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  stat,
  rm
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';

import {
  validatePostmanCollection
} from './validator.mjs';

import {
  parsePostmanSummary
} from './parser.mjs';

import {
  validateImportedCollection
} from './import-validator.mjs';

const execute = promisify(execFile);

export async function isPostmanCliAvailable(
  cliEntry = process.env.POSTMAN_CLI_ENTRY
) {
  if (typeof cliEntry !== 'string' || !isAbsolute(cliEntry)) return false;
  try {
    return (await stat(cliEntry)).isFile();
  } catch {
    return false;
  }
}

export async function runPostmanCollection(
  content,
  allowedUrls,
  runnerOptions = {}
) {
  const collection = validatePostmanCollection(
    content,
    allowedUrls
  );
  return executeValidatedCollection(collection, runnerOptions);
}

export async function runImportedCollection(
  content,
  allowedUrls,
  runnerOptions = {}
) {
  const collection = validateImportedCollection(
    content,
    allowedUrls
  );

  return executeValidatedCollection(collection, runnerOptions);
}

async function executeValidatedCollection(
  collection,
  {
    executeCli = execute,
    cliEntry = process.env.POSTMAN_CLI_ENTRY
  } = {}
) {

  if (!cliEntry || !isAbsolute(cliEntry)) {
    throw new Error(
      'Postman CLI no esta configurado.'
    );
  }

  try {
    const entry = await stat(cliEntry);

    if (!entry.isFile()) {
      throw new Error();
    }
  } catch {
    throw new Error(
      'No se encontro el ejecutable de Postman CLI.'
    );
  }

  const workspace = await mkdtemp(
    join(tmpdir(), 'testpilot-run-')
  );

  try {
    const collectionPath = join(
      workspace,
      'collection.json'
    );

    const reportPath = join(
      workspace,
      'reports'
    );

    await mkdir(reportPath);

    await writeFile(
      collectionPath,
      JSON.stringify(collection),
      'utf8'
    );

    const args = [
      cliEntry,
      'collection',
      'run',
      collectionPath,
      '--output',
      reportPath,
      '--working-dir',
      workspace,
      '--no-report-events',
      '--no-upload-headers',
      '--no-upload-request-bodies',
      '--no-upload-response-bodies',
      '--no-insecure-file-read',
      '--ignore-redirects',
      '--timeout',
      '30000',
      '--timeout-request',
      '10000',
      '--timeout-script',
      '5000'
    ];

    let exitCode = 0;

    try {
      await executeCli(process.execPath, args, {
        cwd: workspace,
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          POSTMAN_CLI_SKIP_UPDATE_CHECK: '1'
        },
        timeout: 45000,
        maxBuffer: 1048576
      });

    } catch (error) {

      if (
        error.killed ||
        error.signal ||
        typeof error.code !== 'number'
      ) {
        throw new Error(
          'La ejecucion de Postman fue interrumpida.'
        );
      }

      exitCode = error.code;
    }

    const files = await readdir(reportPath, {
      withFileTypes: true
    });

    const summaries = files.filter(
      file => file.isFile() &&
        file.name.endsWith(
          '.collection-run-summary.yaml'
        )
    );

    if (summaries.length !== 1) {
      throw new Error(
        'No se encontro un reporte valido.'
      );
    }

    const summaryPath = join(
      reportPath,
      summaries[0].name
    );

    const summaryInfo = await stat(summaryPath);

    if (summaryInfo.size > 1048576) {
      throw new Error(
        'El reporte supera el limite permitido.'
      );
    }

    const summary = await readFile(
      summaryPath,
      'utf8'
    );

    const executions = files.filter(
      file => file.isFile() &&
        file.name.endsWith(
          '.collection-run-executions.yaml'
        )
    );

    if (
      executions.length !== 1 ||
      !/^[a-zA-Z0-9._-]+\.collection-run-executions\.yaml$/.test(
        executions[0]?.name || ''
      )
    ) {
      throw new Error(
        'No se encontro el reporte de solicitudes individuales.'
      );
    }

    const executionsPath = join(
      reportPath,
      executions[0].name
    );
    const executionsInfo = await stat(executionsPath);

    if (executionsInfo.size > 1048576) {
      throw new Error(
        'El reporte de solicitudes supera el limite permitido.'
      );
    }

    const executionReport = await readFile(
      executionsPath,
      'utf8'
    );
    const result = parsePostmanSummary(
      summary,
      executionReport
    );

    if (
      (exitCode !== 0 && result.status === 'passed') ||
      (exitCode === 0 && result.status === 'failed')
    ) {
      throw new Error(
        'El codigo de salida no coincide con el reporte.'
      );
    }

    return {
      ...result,
      exitCode,
      engine: 'postman-cli'
    };

  } finally {

    await rm(workspace, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100
    });

  }
}
