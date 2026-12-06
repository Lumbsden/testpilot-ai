import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { REPORT_BRAND } from './qa-report.mjs';

async function source(path) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

test('Keeps LUMBSDEN attribution in application, reports and Windows distribution', async () => {
  const [packageJson, html, sidebar, readme, startScript, installScript] =
    await Promise.all([
      source('../package.json').then(JSON.parse),
      source('../index.html'),
      source('../src/components/layout/WorkspaceChrome.tsx'),
      source('../README.md'),
      source('../scripts/Start-TestPilot.ps1'),
      source('../scripts/Install-TestPilot.ps1')
    ]);

  assert.equal(packageJson.author, REPORT_BRAND);
  assert.match(html, /<meta name="author" content="LUMBSDEN"/);
  assert.match(html, /%APP_VERSION%/);
  assert.match(sidebar, /<strong className="tp-author-mark">LUMBSDEN<\/strong>/);
  assert.doesNotMatch(sidebar, /GOLDEN ECLIPSE/);
  assert.match(readme, /Autoría de la distribución: \*\*LUMBSDEN\*\*/);
  assert.match(startScript, /LUMBSDEN \| TestPilot AI/);
  assert.match(installScript, /LUMBSDEN \| TestPilot AI/);
});
