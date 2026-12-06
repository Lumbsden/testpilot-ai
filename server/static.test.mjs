import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveStatic } from './static.mjs';
import { createApi } from './index.mjs';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-static-'));
  await mkdir(join(directory, 'assets'));
  await writeFile(join(directory, 'index.html'), '<main>local app</main>');
  await writeFile(join(directory, 'assets', 'app.js'), 'export {};');
  return directory;
}

function responseCapture() {
  return {
    headers: {},
    status: null,
    body: null,
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = headers;
      return this;
    },
    end(body) {
      this.body = body;
    }
  };
}

test('Serves the built application and assets with restrictive defaults', async () => {
  const directory = await fixture();
  try {
    const response = responseCapture();
    assert.equal(await serveStatic({
      method: 'GET',
      url: '/',
      headers: { accept: 'text/html' }
    }, response, { directory }), true);
    assert.equal(response.status, 200);
    assert.equal(response.headers['Content-Type'], 'text/html; charset=utf-8');
    assert.equal(response.body.toString(), '<main>local app</main>');

    const asset = responseCapture();
    assert.equal(await serveStatic({
      method: 'GET',
      url: '/assets/app.js',
      headers: {}
    }, asset, { directory }), true);
    assert.equal(asset.headers['Content-Type'], 'text/javascript; charset=utf-8');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Does not expose files outside the distribution or intercept API routes', async () => {
  const directory = await fixture();
  try {
    const traversal = responseCapture();
    assert.equal(await serveStatic({
      method: 'GET',
      url: '/%2e%2e/secret.txt',
      headers: {}
    }, traversal, { directory }), true);
    assert.notEqual(traversal.status, 200);

    const api = responseCapture();
    assert.equal(await serveStatic({
      method: 'GET',
      url: '/api/health',
      headers: {}
    }, api, { directory }), false);

    const unsupportedMethod = responseCapture();
    assert.equal(await serveStatic({
      method: 'POST',
      url: '/',
      headers: {}
    }, unsupportedMethod, { directory }), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Serves the production SPA through the loopback API server with security headers', async () => {
  const directory = await fixture();
  const server = createApi({ staticDirectory: directory });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(await response.text(), '<main>local app</main>');
    assert.equal((await fetch(
      `http://127.0.0.1:${server.address().port}/api/not-found`
    )).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
