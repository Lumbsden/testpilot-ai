import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isPostmanCliAvailable,
  runImportedCollection
} from './postman/runner.mjs';

const collection = JSON.stringify({
  info: {
    name: 'Sanitized local fixture',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
  },
  item: [{
    name: 'Local health check',
    request: {
      method: 'GET',
      url: 'http://127.0.0.1:3001/api/health'
    }
  }]
});
const allowedUrls = ['http://127.0.0.1:3001/api/health'];
const fixtureDirectory = fileURLToPath(new URL('./fixtures/', import.meta.url));
const fakeCliEntry = join(fixtureDirectory, 'postman-cli-summary.yaml');

test('Reports Postman CLI availability without revealing its configured path', async () => {
  assert.equal(await isPostmanCliAvailable(fakeCliEntry), true);
  assert.equal(
    await isPostmanCliAvailable(join(fixtureDirectory, 'missing-postman.js')),
    false
  );
  assert.equal(await isPostmanCliAvailable(join('relative', 'postman.js')), false);
});

test('Disables Postman run events, update checks, and header/body uploads', async () => {
  const calls = [];
  const executeCli = async (executable, args, options) => {
    calls.push({ executable, args, options });
    const reportDirectory = args[args.indexOf('--output') + 1];
    await mkdir(reportDirectory, { recursive: true });
    await Promise.all([
      copyFile(
        join(fixtureDirectory, 'postman-cli-summary.yaml'),
        join(reportDirectory, 'fixture.collection-run-summary.yaml')
      ),
      copyFile(
        join(fixtureDirectory, 'postman-cli-executions.yaml'),
        join(reportDirectory, 'fixture.collection-run-executions.yaml')
      )
    ]);
  };
  const result = await runImportedCollection(collection, allowedUrls, {
    executeCli,
    cliEntry: fakeCliEntry
  });
  const [{ args, options }] = calls;

  assert.equal(result.engine, 'postman-cli');
  assert.ok(args.includes('--no-report-events'));
  assert.ok(args.includes('--no-upload-headers'));
  assert.ok(args.includes('--no-upload-request-bodies'));
  assert.ok(args.includes('--no-upload-response-bodies'));
  assert.ok(args.includes('--ignore-redirects'));
  assert.equal(options.env.POSTMAN_CLI_SKIP_UPDATE_CHECK, '1');
  assert.equal(options.shell, false);
});

test('Removes temporary collection and report files after CLI execution', async () => {
  let workspace;
  const executeCli = async (_executable, args) => {
    workspace = args[args.indexOf('--working-dir') + 1];
    const reportDirectory = args[args.indexOf('--output') + 1];
    await mkdir(reportDirectory, { recursive: true });
    await Promise.all([
      copyFile(
        join(fixtureDirectory, 'postman-cli-summary.yaml'),
        join(reportDirectory, 'fixture.collection-run-summary.yaml')
      ),
      copyFile(
        join(fixtureDirectory, 'postman-cli-executions.yaml'),
        join(reportDirectory, 'fixture.collection-run-executions.yaml')
      )
    ]);
  };

  await runImportedCollection(collection, allowedUrls, {
    executeCli,
    cliEntry: fakeCliEntry
  });
  await assert.rejects(stat(workspace), { code: 'ENOENT' });
});
