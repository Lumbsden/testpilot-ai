import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  QaDocumentStore,
  QaDocumentStoreError
} from './qa-document-store.mjs';

const projectId = 'c0c6a9c5-86aa-4ac7-a2af-89eb49225ca1';
const caseId = 'f7d01bc5-2097-4e31-b50d-6ef324aac112';
const timestamp = '2026-12-05T12:00:00.000Z';

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), 'testpilot-qa-documents-'));
  try {
    await run(join(directory, 'qa-documents.json'), directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function snapshot() {
  return {
    schemaVersion: 1,
    generatedAt: timestamp,
    generatedBy: 'QA',
    project: { name: 'Local QA' },
    summary: { requirements: 1 },
    requirements: [],
    testCases: [],
    apiRuns: [],
    defects: [],
    evidences: [],
    exclusions: [],
    limitations: [],
    conclusion: 'Further review required.',
    approval: { status: 'draft', submittedAt: null, reviews: [] }
  };
}

function pngHeader() {
  const bytes = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(1, 16);
  bytes.writeUInt32BE(1, 20);
  return bytes;
}

test('Stores project evidence as a verified blob with sanitized metadata', async () => {
  await withStore(async (filePath, directory) => {
    const store = new QaDocumentStore({ filePath });
    const evidence = await store.addEvidence(projectId, {
      entityType: 'testCase',
      entityId: caseId,
      fileName: 'screen capture.png',
      mediaType: 'image/png',
      uploadedBy: 'QA'
    }, pngHeader(), [caseId]);
    assert.equal(evidence.fileName, 'screen capture.png');
    assert.equal(evidence.sizeBytes, 24);
    assert.match(evidence.sha256, /^[a-f0-9]{64}$/);

    const restored = await new QaDocumentStore({ filePath }).getEvidence(projectId, evidence.id);
    assert.deepEqual(restored.bytes, pngHeader());
    assert.equal(restored.metadata.id, evidence.id);
    assert.equal((await store.listProject(projectId)).evidences.length, 1);
    assert.equal(await readFile(join(directory, 'qa-evidence', evidence.blobName)).then(data => data.length), 24);
  });
});

test('Rejects unsafe evidence type, path and cross-project references', async () => {
  await withStore(async filePath => {
    const store = new QaDocumentStore({ filePath });
    const input = {
      entityType: 'testCase',
      entityId: caseId,
      fileName: 'evidence.png',
      mediaType: 'image/png',
      uploadedBy: 'QA'
    };
    await assert.rejects(
      store.addEvidence(projectId, { ...input, fileName: '..\\evidence.png' }, pngHeader(), [caseId]),
      error => error instanceof QaDocumentStoreError && error.status === 400
    );
    await assert.rejects(
      store.addEvidence(projectId, { ...input, entityType: 'unknown' }, pngHeader(), [caseId]),
      error => error instanceof QaDocumentStoreError && error.status === 400
    );
    await assert.rejects(
      store.addEvidence(projectId, input, Buffer.from('<script>alert(1)</script>'), [caseId]),
      error => error instanceof QaDocumentStoreError && error.status === 415
    );
    await assert.rejects(
      store.addEvidence(projectId, input, pngHeader(), []),
      error => error instanceof QaDocumentStoreError && error.status === 400
    );
    assert.equal((await store.listProject(projectId)).evidences.length, 0);
  });
});

test('Creates immutable report versions and requires explicit human review', async () => {
  await withStore(async filePath => {
    const store = new QaDocumentStore({ filePath });
    const first = await store.createReport(projectId, {
      title: 'QA acceptance report',
      createdBy: 'QA',
      snapshot: snapshot()
    });
    const second = await store.createReport(projectId, {
      title: 'QA acceptance report',
      createdBy: 'QA',
      snapshot: { ...snapshot(), conclusion: 'A new revision was created.' }
    });
    assert.equal(first.version, 1);
    assert.equal(first.status, 'draft');
    assert.equal(second.version, 2);
    await assert.rejects(
      store.reviewReport(projectId, first.id, {
        reviewer: 'Director QA',
        decision: 'approve',
        comments: 'Reviewed'
      }),
      error => error instanceof QaDocumentStoreError && error.status === 409
    );

    const submitted = await store.submitReport(projectId, first.id);
    assert.equal(submitted.status, 'in-review');
    const reviewed = await store.reviewReport(projectId, first.id, {
      reviewer: 'Director QA',
      decision: 'approve',
      comments: 'Reviewed against the attached criteria.'
    });
    assert.equal(reviewed.report.status, 'approved');
    assert.equal(reviewed.review.reviewer, 'Director QA');
    const restored = await new QaDocumentStore({ filePath }).getReport(projectId, first.id);
    assert.equal(restored.status, 'approved');
    assert.equal(restored.reviews.length, 1);
    assert.equal(restored.snapshot.conclusion, 'Further review required.');
  });
});

test('Does not overwrite corrupt document storage or leave blobs after metadata failure', async () => {
  await withStore(async (filePath, directory) => {
    const corrupt = '{"schemaVersion":1,"evidences":[]}';
    await (await import('node:fs/promises')).writeFile(filePath, corrupt);
    const store = new QaDocumentStore({ filePath });
    await assert.rejects(store.listProject(projectId), /no es compatible/);
    assert.equal(await readFile(filePath, 'utf8'), corrupt);

    await rm(filePath);
    const failing = new QaDocumentStore({
      filePath,
      renameFile: async () => { throw new Error('injected metadata failure'); }
    });
    await assert.rejects(
      failing.addEvidence(projectId, {
        entityType: 'testCase',
        entityId: caseId,
        fileName: 'screen.png',
        mediaType: 'image/png',
        uploadedBy: 'QA'
      }, pngHeader(), [caseId]),
      /No se pudo guardar/
    );
    const evidenceDirectory = join(directory, 'qa-evidence');
    const { readdir } = await import('node:fs/promises');
    assert.deepEqual(await readdir(evidenceDirectory), []);
  });
});
