import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QaStoreError, QaWorkspaceStore } from './qa-store.mjs';

const fields = {
  name: 'Proyecto de validación local',
  organization: 'Organización de prueba',
  description: 'Validación de flujos funcionales',
  qaLead: 'Responsable QA',
  environment: 'Local',
  softwareVersion: '1.0.0',
  cycle: 'Ciclo 1'
};

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-qa-'));
  try {
    await run(join(directory, 'qa-projects.json'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('Persists projects across store instances and validates updates', async () => {
  await withStore(async filePath => {
    const first = new QaWorkspaceStore({ filePath });
    const created = await first.createProject(fields);
    const recovered = await new QaWorkspaceStore({ filePath }).getProject(created.id);
    assert.deepEqual(recovered, created);

    const updated = await first.updateProject(created.id, {
      softwareVersion: '1.1.0'
    });
    assert.equal(updated.softwareVersion, '1.1.0');
    assert.equal(updated.name, created.name);
    assert.ok(Date.parse(updated.updatedAt) >= Date.parse(created.updatedAt));
  });
});

test('Archives without deleting data and prevents subsequent metadata edits', async () => {
  await withStore(async filePath => {
    const store = new QaWorkspaceStore({ filePath });
    const project = await store.createProject(fields);
    const archived = await store.archiveProject(project.id);
    assert.equal(archived.state, 'archived');
    assert.equal(archived.archivedAt, archived.updatedAt);
    assert.equal((await store.getProject(project.id)).name, project.name);
    await assert.rejects(
      store.updateProject(project.id, { name: 'Nuevo nombre' }),
      error => error instanceof QaStoreError && error.status === 409
    );
    assert.equal((await store.listProjects()).length, 1);
  });
});

test('Rejects unknown fields and does not persist invalid projects', async () => {
  await withStore(async filePath => {
    const store = new QaWorkspaceStore({ filePath });
    await assert.rejects(
      store.createProject({ ...fields, secret: 'must not persist' }),
      error => error instanceof QaStoreError && error.status === 400
    );
    await assert.rejects(
      store.createProject({ ...fields, name: '   ' }),
      error => error instanceof QaStoreError && error.status === 400
    );
    assert.deepEqual(await store.listProjects(), []);
  });
});

test('Serializes concurrent project creation across store instances', async () => {
  await withStore(async filePath => {
    const first = new QaWorkspaceStore({ filePath });
    const second = new QaWorkspaceStore({ filePath });
    const created = await Promise.all([
      first.createProject(fields),
      second.createProject({ ...fields, name: 'Otro proyecto local' })
    ]);
    assert.equal(new Set(created.map(project => project.id)).size, 2);
    assert.equal((await first.listProjects()).length, 2);
  });
});

test('Leaves corrupt storage untouched and surfaces the failure', async () => {
  await withStore(async filePath => {
    const corrupt = '{"schemaVersion":1,"projects":[{"invalid":true}]}';
    await writeFile(filePath, corrupt);
    const store = new QaWorkspaceStore({ filePath });
    await assert.rejects(store.listProjects(), /no cumple el esquema|no es compatible/);
    await assert.rejects(store.createProject(fields), /no cumple el esquema|no es compatible/);
    assert.equal(await readFile(filePath, 'utf8'), corrupt);
  });
});

test('Preserves existing data when atomic replacement fails', async () => {
  await withStore(async filePath => {
    const first = new QaWorkspaceStore({ filePath });
    const original = await first.createProject(fields);
    const failing = new QaWorkspaceStore({
      filePath,
      renameFile: async () => { throw new Error('injected file failure'); }
    });
    await assert.rejects(
      failing.updateProject(original.id, { name: 'No debe reemplazar' }),
      /No se pudo escribir/
    );
    assert.equal((await first.getProject(original.id)).name, fields.name);
  });
});
