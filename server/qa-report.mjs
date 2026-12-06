import { escapeCsvCell } from '../shared/csv.mjs';
import { sanitizeReportText } from './postman/sanitize.mjs';

const REPORT_SCHEMA_VERSION = 1;
const MAX_EXCLUSION_ITEMS = 100;
const MAX_REPORT_TEXT = 5000;
export const REPORT_BRAND = 'LUMBSDEN';

const DISPLAY_LABELS = {
  draft: 'Borrador',
  'in-review': 'En revisión',
  approved: 'Aprobado',
  'changes-requested': 'Cambios solicitados',
  'request-changes': 'Cambios solicitados',
  rejected: 'Rechazado',
  low: 'Baja',
  medium: 'Media',
  high: 'Alta',
  critical: 'Crítica',
  active: 'Activo',
  retired: 'Retirado',
  passed: 'Aprobado',
  failed: 'Fallido',
  blocked: 'Bloqueado',
  open: 'Abierto',
  'in-progress': 'En curso',
  fixed: 'Corregido',
  retest: 'Pendiente de retesting',
  closed: 'Cerrado',
  positive: 'Positivo',
  negative: 'Negativo',
  boundary: 'Límite',
  regression: 'Regresión',
  assertion_failed: 'Assertion fallida',
  'assertion-failed': 'Assertion fallida',
  transport_error: 'Error de transporte',
  'transport-error': 'Error de transporte',
  error: 'Error',
  incomplete: 'Incompleto'
};

function cleanReportText(value, maxLength = MAX_REPORT_TEXT, allowEmpty = false) {
  if (
    typeof value !== 'string' ||
    value.length > maxLength ||
    (!allowEmpty && value.trim().length === 0)
  ) {
    throw new Error('El texto del informe no es válido.');
  }
  return sanitizeReportText(value, maxLength);
}

function reportLabel(value) {
  return DISPLAY_LABELS[value] ?? value;
}

function readableDate(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    return 'No disponible';
  }
  return new Intl.DateTimeFormat('es', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(value));
}

function markdownText(value, fallback = 'No disponible') {
  const text = typeof value === 'string' && value.length
    ? sanitizeReportText(value, MAX_REPORT_TEXT)
    : fallback;
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/\r?\n/g, ' / ')
    .replace(/([\\`*_{}\[\]()#+.!|>~-])/g, '\\$1');
}

function markdownTable(rows) {
  return [
    `| ${rows[0].map(markdownText).join(' | ')} |`,
    `| ${rows[0].map(() => '---').join(' | ')} |`,
    ...rows.slice(1).map(row => `| ${row.map(markdownText).join(' | ')} |`)
  ].join('\n');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function latestRunsByCase(manualExecutions) {
  const latest = new Map();
  for (const run of manualExecutions) {
    const previous = latest.get(run.testCaseId);
    if (!previous || run.executedAt > previous.executedAt) {
      latest.set(run.testCaseId, run);
    }
  }
  return latest;
}

function sanitizeManualExecution(run, manualExecutions) {
  const previous = run.retestOfRunId
    ? manualExecutions.find(item => item.id === run.retestOfRunId)
    : null;
  return {
    outcome: run.outcome,
    actualResult: cleanReportText(run.actualResult, 5000, true),
    notes: cleanReportText(run.notes, 5000, true),
    executedBy: cleanReportText(run.executedBy, 120),
    executedAt: run.executedAt,
    retestOf: previous
      ? {
        outcome: previous.outcome,
        executedAt: previous.executedAt
      }
      : null
  };
}

function sanitizeHistoryRecord(record) {
  if (!isRecord(record)) return null;
  return {
    collectionName: cleanReportText(record.collectionName, 120),
    executedAt: record.executedAt,
    status: record.status,
    requests: record.requests,
    requestErrors: record.requestErrors,
    assertions: record.assertions,
    passed: record.passed,
    failed: record.failed,
    durationMs: record.durationMs,
    averageResponseMs: record.averageResponseMs,
    successRate: record.successRate,
    exitCode: record.exitCode,
    engine: record.engine,
    requestResults: record.requestResults.map(result => ({
      name: cleanReportText(result.name, 240),
      method: result.method,
      status: result.status,
      statusCode: result.statusCode,
      durationMs: result.durationMs,
      assertions: result.assertions.map(assertion => ({
        name: cleanReportText(assertion.name, 240),
        status: assertion.status
      })),
      errors: result.errors.map(error => ({ code: error.code }))
    }))
  };
}

export function createQaReportSnapshot({
  project,
  domainData,
  historyRecords,
  evidences = [],
  createdBy,
  exclusions,
  conclusion,
  recommendations = [],
  generatedAt = new Date().toISOString()
}) {
  if (
    !isRecord(project) ||
    !isRecord(domainData) ||
    !Array.isArray(historyRecords) ||
    !Array.isArray(evidences) ||
    !Array.isArray(exclusions) ||
    exclusions.length > MAX_EXCLUSION_ITEMS ||
    !Array.isArray(recommendations) ||
    recommendations.length > 20 ||
    !domainData.requirements ||
    !domainData.testCases ||
    !domainData.manualExecutions ||
    !domainData.defects ||
    !domainData.apiRunLinks
  ) {
    throw new Error('Los datos del informe no cumplen el esquema esperado.');
  }

  const byHistoryId = new Map(
    historyRecords
      .filter(record => isRecord(record) && typeof record.id === 'string')
      .map(record => [record.id, record])
  );
  const requirementById = new Map(
    domainData.requirements.map(item => [item.id, item])
  );
  const caseById = new Map(
    domainData.testCases.map(item => [item.id, item])
  );
  const defectById = new Map(
    domainData.defects.map(item => [item.id, item])
  );
  const manualExecutionById = new Map(
    domainData.manualExecutions.map(item => [item.id, item])
  );
  const apiRunById = new Map(
    domainData.apiRunLinks.map(item => [item.id, item])
  );
  const latestRuns = latestRunsByCase(domainData.manualExecutions);
  const activeCases = domainData.testCases.filter(item => item.status === 'active');
  const executedCases = activeCases.filter(item => latestRuns.has(item.id));
  const outcomeCount = outcome =>
    executedCases.filter(item => latestRuns.get(item.id).outcome === outcome).length;
  const apiRuns = domainData.apiRunLinks.map(link => {
    const record = byHistoryId.get(link.historyExecutionId);
    return {
      linkedAt: link.linkedAt,
      testCaseIds: link.testCaseIds,
      linkedTestCases: link.testCaseIds.map(id => {
        const testCase = domainData.testCases.find(item => item.id === id);
        return testCase
          ? {
            key: cleanReportText(testCase.key, 32),
            title: cleanReportText(testCase.title, 200),
            requirementKeys: testCase.requirementIds
              .map(id => requirementById.get(id)?.key)
              .filter(Boolean)
          }
          : null;
      }).filter(Boolean),
      requestMappings: (link.requestMappings ?? []).map(mapping => ({
        requestIndex: mapping.requestIndex,
        linkedTestCases: mapping.testCaseIds.map(id => {
          const testCase = domainData.testCases.find(item => item.id === id);
          return testCase
            ? {
              key: cleanReportText(testCase.key, 32),
              title: cleanReportText(testCase.title, 200)
            }
            : null;
        }).filter(Boolean)
      })),
      historyExecutionId: link.historyExecutionId,
      result: record ? sanitizeHistoryRecord(record) : null
    };
  });
  const requirements = domainData.requirements.map(item => ({
    key: cleanReportText(item.key, 32),
    title: cleanReportText(item.title, 200),
    description: cleanReportText(item.description, 10000),
    reproductionSteps: cleanReportText(item.reproductionSteps ?? '', 5000, true),
    expectedResult: cleanReportText(item.expectedResult ?? '', 5000, true),
    observedResult: cleanReportText(item.observedResult ?? '', 5000, true),
    priority: item.priority,
    status: item.status,
    acceptanceCriteria: item.acceptanceCriteria.map(criterion =>
      cleanReportText(criterion, 1000)
    ),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt
  }));
  const cases = domainData.testCases.map(item => ({
    key: cleanReportText(item.key, 32),
    title: cleanReportText(item.title, 200),
    preconditions: cleanReportText(item.preconditions, 5000, true),
    steps: item.steps.map(step => cleanReportText(step, 2000)),
    expected: cleanReportText(item.expected, 5000),
    requirementKeys: item.requirementIds
      .map(id => requirementById.get(id)?.key)
      .filter(Boolean),
    priority: item.priority,
    kind: cleanReportText(item.kind, 40),
    status: item.status,
    requirementIds: item.requirementIds,
    executions: domainData.manualExecutions
      .filter(run => run.testCaseId === item.id)
      .sort((left, right) => left.executedAt.localeCompare(right.executedAt))
      .map(run => sanitizeManualExecution(run, domainData.manualExecutions))
  }));
  const defects = domainData.defects.map(item => ({
    key: cleanReportText(item.key, 32),
    title: cleanReportText(item.title, 200),
    description: cleanReportText(item.description, 10000),
    requirementKeys: item.requirementIds
      .map(id => requirementById.get(id)?.key)
      .filter(Boolean),
    testCaseKeys: item.testCaseIds
      .map(id => caseById.get(id)?.key)
      .filter(Boolean),
    severity: item.severity,
    priority: item.priority,
    status: item.status,
    requirementIds: item.requirementIds,
    testCaseIds: item.testCaseIds,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt
  }));
  const sanitizedEvidence = evidences.map(item => ({
    id: typeof item.id === 'string' ? cleanReportText(item.id, 36) : null,
    fileName: cleanReportText(item.fileName, 255),
    mediaType: item.mediaType,
    sizeBytes: item.sizeBytes,
    sha256: item.sha256,
    linkedEntityType: item.entityType ?? item.linkedEntityType,
    linkedEntityId: item.entityId,
    linkedEntityLabel: item.linkedEntityType === 'requirement'
      ? requirementById.get(item.entityId)?.key ?? 'Requisito no disponible'
      : item.linkedEntityType === 'testCase'
        ? caseById.get(item.entityId)?.key ?? 'Caso no disponible'
        : item.linkedEntityType === 'defect'
          ? defectById.get(item.entityId)?.key ?? 'Defecto no disponible'
          : item.linkedEntityType === 'manualExecution'
            ? manualExecutionById.get(item.entityId)
              ? `Ejecución ${manualExecutionById.get(item.entityId).outcome} · ${caseById.get(manualExecutionById.get(item.entityId).testCaseId)?.key ?? 'Caso no disponible'}`
              : 'Ejecución manual no disponible'
            : apiRunById.get(item.entityId)
              ? byHistoryId.get(apiRunById.get(item.entityId).historyExecutionId)?.collectionName ?? 'Ejecución Postman'
              : 'Ejecución Postman no disponible',
    uploadedAt: item.uploadedAt,
    uploadedBy: cleanReportText(item.uploadedBy, 120)
  }));
  const cleanExclusions = exclusions.map(item =>
    cleanReportText(item, 1000)
  );
  const limitations = [
    'Este documento refleja únicamente los registros locales existentes al momento de generarlo.',
    'La aprobación del informe requiere una acción humana explícita.',
    'El esquema actual no mantiene un registro de riesgos separado de las limitaciones documentadas.'
  ];
  if (apiRuns.some(item => item.requestMappings.length === 0)) {
    limitations.push('Las métricas de colección Postman no se atribuyen a casos sin una asociación explícita por solicitud.');
  }
  if (sanitizedEvidence.length === 0) {
    limitations.push('No hay archivos de evidencia adjuntos a este proyecto.');
  }
  if (apiRuns.some(item => item.result === null)) {
    limitations.push('Al menos una ejecución Postman vinculada ya no está disponible en el historial.');
  }
  if (executedCases.length < activeCases.length) {
    limitations.push('Hay casos manuales activos sin una ejecución registrada.');
  }
  const reportConclusion = cleanReportText(conclusion, 5000);
  const reportRecommendations = recommendations.map(item =>
    cleanReportText(item, 1000)
  );
  const reportAuthor = cleanReportText(createdBy, 120);
  const projectSnapshot = {
    name: cleanReportText(project.name, 120),
    organization: cleanReportText(project.organization, 120),
    description: cleanReportText(project.description, 2000),
    qaLead: cleanReportText(project.qaLead, 120),
    environment: cleanReportText(project.environment, 100),
    softwareVersion: cleanReportText(project.softwareVersion, 80),
    cycle: cleanReportText(project.cycle, 80)
  };

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    publisher: REPORT_BRAND,
    generatedAt,
    generatedBy: reportAuthor,
    project: projectSnapshot,
    summary: {
      requirements: requirements.length,
      approvedRequirements: requirements.filter(item => item.status === 'approved').length,
      activeCases: activeCases.length,
      executedCases: executedCases.length,
      pendingCases: activeCases.length - executedCases.length,
      passedCases: outcomeCount('passed'),
      failedCases: outcomeCount('failed'),
      blockedCases: outcomeCount('blocked'),
      manualSuccessRate: executedCases.length > 0
        ? Math.round(outcomeCount('passed') / executedCases.length * 100)
        : null,
      defects: defects.length,
      openDefects: defects.filter(item =>
        !['closed', 'rejected'].includes(item.status)
      ).length,
      postmanRuns: apiRuns.filter(item => item.result !== null).length
    },
    requirements,
    testCases: cases,
    apiRuns,
    defects,
    evidences: sanitizedEvidence,
    exclusions: cleanExclusions,
    limitations,
    conclusion: reportConclusion,
    recommendations: reportRecommendations,
    approval: {
      status: 'draft',
      submittedAt: null,
      reviews: []
    }
  };
}

export function toQaReportCsv(report) {
  const rows = [
    ['Sección', 'Identificador', 'Elemento', 'Estado', 'Detalle', 'Fecha'],
    ['Documento', report.report?.id ?? '', report.report?.title ?? 'Informe técnico QA', reportLabel(report.approval.status), `Versión: ${report.report?.version ?? 'No asignada'}; creado por: ${report.report?.createdBy ?? report.generatedBy}`, readableDate(report.report?.createdAt ?? report.generatedAt)],
    ['Documento', '', 'Autoría', REPORT_BRAND, 'Informe local', ''],
    ['Resumen', '', 'Proyecto', report.project.name, report.project.organization, readableDate(report.generatedAt)],
    ['Resumen', '', 'Requisitos', String(report.summary.requirements), `Aprobados: ${report.summary.approvedRequirements}`, ''],
    ['Resumen', '', 'Casos activos', String(report.summary.activeCases), `Ejecutados: ${report.summary.executedCases}; pendientes: ${report.summary.pendingCases}`, ''],
    ['Resumen', '', 'Resultado manual', `Aprobados: ${report.summary.passedCases}; fallidos: ${report.summary.failedCases}; bloqueados: ${report.summary.blockedCases}`, report.summary.manualSuccessRate === null ? 'Tasa no disponible' : `${report.summary.manualSuccessRate}%`, ''],
    ['Resumen', '', 'Defectos', String(report.summary.defects), `Abiertos: ${report.summary.openDefects}`, '']
  ];
  for (const requirement of report.requirements) {
    rows.push([
      'Requisito',
      requirement.key,
      requirement.title,
      reportLabel(requirement.status),
      requirement.acceptanceCriteria.join(' | '),
      readableDate(requirement.updatedAt)
    ]);
  }
  for (const testCase of report.testCases) {
    rows.push([
      'Caso',
      testCase.key,
      testCase.title,
      reportLabel(testCase.status),
      `Requisitos: ${testCase.requirementIds.join('; ')} | Esperado: ${testCase.expected}`,
      ''
    ]);
    for (const run of testCase.executions) {
      rows.push([
        'Ejecución manual',
        testCase.key,
        testCase.title,
        reportLabel(run.outcome),
        `Observado: ${run.actualResult} | Notas: ${run.notes} | Retesting de: ${run.retestOf ? `${reportLabel(run.retestOf.outcome)} · ${readableDate(run.retestOf.executedAt)}` : 'No aplica'}`,
        readableDate(run.executedAt)
      ]);
    }
  }
  for (const apiRun of report.apiRuns) {
    rows.push([
      'Postman',
      apiRun.historyExecutionId,
      apiRun.result?.collectionName ?? 'Ejecución no disponible',
      apiRun.result ? reportLabel(apiRun.result.status) : 'No disponible',
      apiRun.result
        ? `Casos relacionados: ${apiRun.linkedTestCases.map(item => item?.key ?? 'No disponible').join('; ')} | Assertions: ${apiRun.result.assertions}; aprobadas: ${apiRun.result.passed}; fallidas: ${apiRun.result.failed}`
        : 'No se incluyen métricas porque el historial no está disponible.',
      readableDate(apiRun.result?.executedAt ?? apiRun.linkedAt)
    ]);
    for (const request of apiRun.result?.requestResults ?? []) {
      rows.push([
        'Solicitud Postman',
        apiRun.historyExecutionId,
        `${request.method} ${request.name}`,
        reportLabel(request.status),
        `HTTP: ${request.statusCode ?? 'No disponible'}; duración: ${request.durationMs ?? 'No disponible'} ms; errores: ${request.errors.map(error => error.code ?? 'No disponible').join('; ')}`,
        readableDate(apiRun.result?.executedAt ?? apiRun.linkedAt)
      ]);
      for (const assertion of request.assertions) {
        rows.push([
          'Assertion Postman',
          apiRun.historyExecutionId,
          `${request.name}: ${assertion.name}`,
          reportLabel(assertion.status),
          '',
          readableDate(apiRun.result?.executedAt ?? apiRun.linkedAt)
        ]);
      }
    }
  }
  for (const defect of report.defects) {
    rows.push([
      'Defecto',
      defect.key,
      defect.title,
      reportLabel(defect.status),
      [
        `Severidad: ${reportLabel(defect.severity)}`,
        defect.description,
        defect.reproductionSteps ? `Pasos: ${defect.reproductionSteps}` : '',
        defect.expectedResult ? `Esperado: ${defect.expectedResult}` : '',
        defect.observedResult ? `Observado: ${defect.observedResult}` : '',
        `Requisitos: ${defect.requirementKeys.join('; ')}`,
        `Casos: ${defect.testCaseKeys.join('; ')}`
      ].filter(Boolean).join(' | '),
      readableDate(defect.updatedAt)
    ]);
  }
  for (const evidence of report.evidences) {
    rows.push([
      'Evidencia',
      evidence.sha256,
      evidence.fileName,
      evidence.mediaType,
      `${evidence.sizeBytes} bytes | ${evidence.linkedEntityLabel} | ${evidence.uploadedBy}`,
      readableDate(evidence.uploadedAt)
    ]);
  }
  for (const exclusion of report.exclusions) {
    rows.push(['Exclusión', '', exclusion, '', '', '']);
  }
  for (const limitation of report.limitations) {
    rows.push(['Limitación', '', limitation, '', '', '']);
  }
  rows.push(['Conclusión', '', report.conclusion, '', '', '']);
  for (const recommendation of report.recommendations ?? []) {
    rows.push(['Recomendación', '', recommendation, '', '', '']);
  }
  rows.push(['Aprobación humana', '', reportLabel(report.approval.status), 'Requiere revisión', '', report.approval.submittedAt ? readableDate(report.approval.submittedAt) : 'No enviado']);
  for (const review of report.approval.reviews ?? []) {
    rows.push([
      'Revisión humana',
      review.reportId,
      review.reviewer,
      reportLabel(review.decision),
      review.comments,
      readableDate(review.decidedAt)
    ]);
  }
  return '\uFEFF' + rows
    .map(row => row.map(escapeCsvCell).join(','))
    .join('\r\n');
}

export function toQaReportMarkdown(report) {
  const document = report.report ?? {};
  const approval = report.approval ?? {};
  const reviews = Array.isArray(approval.reviews) ? approval.reviews : [];
  const traceRows = report.requirements.map(requirement => {
    const cases = report.testCases
      .filter(testCase => testCase.requirementKeys.includes(requirement.key))
      .map(testCase => `${testCase.key} · ${testCase.title}`)
      .join('; ') || 'Sin casos vinculados';
    const defects = report.defects
      .filter(defect => defect.requirementKeys.includes(requirement.key))
      .map(defect => `${defect.key} · ${reportLabel(defect.status)}`)
      .join('; ') || 'Sin defectos vinculados';
    return [requirement.key, requirement.title, cases, defects, reportLabel(requirement.status)];
  });
  const lines = [
    `# ${markdownText(document.title ?? 'Informe técnico QA')}`,
    '',
    `**Documento:** ${markdownText(document.id ?? 'No asignado')}  `,
    `**Versión:** ${markdownText(String(document.version ?? 'No asignada'))}  `,
    `**Fecha de generación:** ${markdownText(readableDate(report.generatedAt))}  `,
    `**Proyecto:** ${markdownText(report.project.name)}  `,
    `**Ambiente:** ${markdownText(report.project.environment)}  `,
    `**Estado documental:** ${markdownText(reportLabel(approval.status ?? 'draft'))}  `,
    `**Elaborado por:** ${markdownText(report.generatedBy)}  `,
    `**Autoría:** ${REPORT_BRAND}`,
    '',
    '## 1. Resumen ejecutivo',
    '',
    markdownTable([
      ['Indicador', 'Resultado'],
      ['Requisitos', `${report.summary.requirements} (aprobados: ${report.summary.approvedRequirements})`],
      ['Casos activos', `${report.summary.activeCases} (ejecutados: ${report.summary.executedCases}; pendientes: ${report.summary.pendingCases})`],
      ['Resultados manuales', `Aprobados: ${report.summary.passedCases}; fallidos: ${report.summary.failedCases}; bloqueados: ${report.summary.blockedCases}`],
      ['Tasa manual de aprobación', report.summary.manualSuccessRate === null ? 'No disponible' : `${report.summary.manualSuccessRate}%`],
      ['Defectos', `${report.summary.defects} (abiertos: ${report.summary.openDefects})`],
      ['Ejecuciones Postman disponibles', String(report.summary.postmanRuns)]
    ]),
    '',
    '## 2. Alcance y exclusiones',
    '',
    markdownText(report.project.description, 'No se registró una descripción del proyecto.'),
    '',
    `Este snapshot contiene ${report.requirements.length} requisito(s), ${report.testCases.length} caso(s), ${report.apiRuns.length} vínculo(s) Postman, ${report.defects.length} defecto(s) y ${report.evidences.length} referencia(s) de evidencia.`,
    '',
    '### Exclusiones declaradas',
    '',
    ...(report.exclusions.length
      ? report.exclusions.map(item => `- ${markdownText(item)}`)
      : ['- No se declararon exclusiones.']),
    '',
    '## 3. Requisitos y criterios de aceptación',
    '',
    ...(report.requirements.length
      ? report.requirements.flatMap(requirement => [
        `### ${markdownText(requirement.key)} · ${markdownText(requirement.title)}`,
        '',
        `**Estado:** ${markdownText(reportLabel(requirement.status))} · **Prioridad:** ${markdownText(reportLabel(requirement.priority))}`,
        '',
        markdownText(requirement.description),
        '',
        'Criterios de aceptación:',
        ...requirement.acceptanceCriteria.map((criterion, index) =>
          `${index + 1}. ${markdownText(criterion)}`
        ),
        ''
      ])
      : ['No hay requisitos registrados.', '']),
    '## 4. Casos manuales, resultados y retesting',
    '',
    ...(report.testCases.length
      ? report.testCases.flatMap(testCase => [
        `### ${markdownText(testCase.key)} · ${markdownText(testCase.title)}`,
        '',
        `**Estado:** ${markdownText(reportLabel(testCase.status))} · **Prioridad:** ${markdownText(reportLabel(testCase.priority))} · **Tipo:** ${markdownText(reportLabel(testCase.kind))}`,
        '',
        `**Requisitos asociados:** ${testCase.requirementKeys.length ? testCase.requirementKeys.map(markdownText).join(', ') : 'Sin vincular'}`,
        '',
        `**Precondiciones:** ${markdownText(testCase.preconditions, 'No especificadas')}`,
        '',
        'Pasos:',
        ...testCase.steps.map((step, index) => `${index + 1}. ${markdownText(step)}`),
        '',
        `**Resultado esperado:** ${markdownText(testCase.expected)}`,
        '',
        'Resultados registrados:',
        ...(testCase.executions.length
          ? [markdownTable([
            ['Resultado', 'Ejecutor', 'Fecha', 'Observado', 'Retesting de'],
            ...testCase.executions.map(run => [
              reportLabel(run.outcome),
              run.executedBy,
              readableDate(run.executedAt),
              run.actualResult || 'No registrado',
              run.retestOf
                ? `${reportLabel(run.retestOf.outcome)} · ${readableDate(run.retestOf.executedAt)}`
                : 'No aplica'
            ])
          ])]
          : ['No hay ejecuciones registradas.']),
        ''
      ])
      : ['No hay casos manuales registrados.', '']),
    '## 5. Ejecuciones API (Postman)',
    '',
    ...(report.apiRuns.length
      ? report.apiRuns.flatMap(run => {
        if (!run.result) {
          return [
            `### Ejecución no disponible (${markdownText(readableDate(run.linkedAt))})`,
            '',
            'No se incluyen métricas porque el registro del historial no está disponible.',
            ''
          ];
        }
        return [
          `### ${markdownText(run.result.collectionName)} · ${markdownText(reportLabel(run.result.status))}`,
          '',
          `**Fecha:** ${markdownText(readableDate(run.result.executedAt))} · **Solicitudes:** ${run.result.requests} · **Assertions:** ${run.result.assertions} (aprobadas: ${run.result.passed}; fallidas: ${run.result.failed}) · **Duración:** ${run.result.durationMs} ms`,
          '',
          `**Casos vinculados:** ${run.linkedTestCases.map(item => item ? `${markdownText(item.key)} · ${markdownText(item.title)}` : '').filter(Boolean).join('; ') || 'No disponible'}`,
          '',
          ...(run.result.requestResults.length
            ? run.result.requestResults.flatMap((request, requestIndex) => [
              `#### ${markdownText(request.method)} ${markdownText(request.name)}`,
              '',
              `Estado: ${markdownText(reportLabel(request.status))} · HTTP ${request.statusCode ?? 'No disponible'} · ${request.durationMs === null ? 'Duración no disponible' : `${request.durationMs} ms`}`,
              `**Casos asociados a esta solicitud:** ${run.requestMappings.find(mapping => mapping.requestIndex === requestIndex)?.linkedTestCases.map(item => `${markdownText(item.key)} · ${markdownText(item.title)}`).join('; ') || 'Sin asociación explícita'}`,
              ...(request.assertions.length
                ? ['Assertions:', ...request.assertions.map(assertion => `- ${markdownText(assertion.name)}: ${markdownText(reportLabel(assertion.status))}`)]
                : ['No hay assertions individuales disponibles.']),
              ...(request.errors.length
                ? ['Errores de transporte/ejecución:', ...request.errors.map(error => `- Código: ${markdownText(error.code ?? 'No disponible')}`)]
                : []),
              ''
            ])
            : ['No hay resultados individuales de solicitudes disponibles.', ''])
        ];
      })
      : ['No hay ejecuciones Postman vinculadas.', '']),
    '## 6. Defectos',
    '',
    ...(report.defects.length
      ? report.defects.flatMap(defect => [
        `### ${markdownText(defect.key)} · ${markdownText(defect.title)}`,
        '',
        `**Estado:** ${markdownText(reportLabel(defect.status))} · **Severidad:** ${markdownText(reportLabel(defect.severity))} · **Prioridad:** ${markdownText(reportLabel(defect.priority))}`,
        '',
        `**Resumen:** ${markdownText(defect.description)}`,
        '',
        `**Pasos de reproducción:** ${markdownText(defect.reproductionSteps, 'No registrados.')}`,
        '',
        `**Resultado esperado:** ${markdownText(defect.expectedResult, 'No registrado.')}`,
        '',
        `**Resultado observado:** ${markdownText(defect.observedResult, 'No registrado.')}`,
        '',
        `**Requisitos:** ${defect.requirementKeys.map(markdownText).join(', ') || 'Sin vincular'} · **Casos:** ${defect.testCaseKeys.map(markdownText).join(', ') || 'Sin vincular'}`,
        ''
      ])
      : ['No hay defectos registrados.', '']),
    '## 7. Evidencias y referencias',
    '',
    ...(report.evidences.length
      ? [markdownTable([
        ['Archivo', 'Tipo', 'Tamaño', 'SHA-256', 'Vinculada a', 'Fecha'],
        ...report.evidences.map(evidence => [
          evidence.fileName,
          evidence.mediaType,
          `${evidence.sizeBytes} bytes`,
          evidence.sha256,
          evidence.linkedEntityLabel,
          readableDate(evidence.uploadedAt)
        ])
      ])]
      : ['No hay evidencias adjuntas al snapshot.']),
    '',
    '## 8. Matriz de trazabilidad',
    '',
    ...(traceRows.length
      ? [markdownTable([
        ['Requisito', 'Criterio/tema', 'Casos vinculados', 'Defectos vinculados', 'Estado'],
        ...traceRows
      ])]
      : ['No hay requisitos para construir la matriz.']),
    '',
    '## 9. Riesgos y limitaciones',
    '',
    '- No existe un registro de riesgos separado en el snapshot; consulte las limitaciones documentadas.',
    ...report.limitations.map(item => `- ${markdownText(item)}`),
    '',
    '## 10. Conclusiones',
    '',
    markdownText(report.conclusion),
    '',
    '### Recomendaciones propuestas',
    '',
    ...(report.recommendations?.length
      ? report.recommendations.map(item => `- ${markdownText(item)}`)
      : ['- No se registraron recomendaciones.']),
    '',
    '## 11. Estado documental y aprobación humana',
    '',
    `**Estado:** ${markdownText(reportLabel(approval.status ?? 'draft'))} · **Enviado a revisión:** ${markdownText(approval.submittedAt ? readableDate(approval.submittedAt) : 'No enviado')}`,
    '',
    ...(reviews.length
      ? [markdownTable([
        ['Revisor', 'Decisión', 'Fecha', 'Comentarios'],
        ...reviews.map(review => [
          review.reviewer,
          reportLabel(review.decision),
          readableDate(review.decidedAt),
          review.comments || 'Sin comentarios'
        ])
      ])]
      : ['No hay decisiones humanas registradas.']),
    '',
    '---',
    '',
    `*Informe local generado por TestPilot AI · ${REPORT_BRAND} · Snapshot ${markdownText(document.id ?? 'No asignado')} · Versión ${markdownText(String(document.version ?? 'No asignada'))}*`,
    ''
  ];

  return lines.join('\n');
}

function validReportEvidence(file, evidence) {
  return isRecord(file) &&
    file.id === evidence.id &&
    Buffer.isBuffer(file.bytes) &&
    file.mediaType === evidence.mediaType &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(file.id);
}

function packageEvidencePath(evidence) {
  const extensions = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'text/plain': 'txt',
  };
  const extension = extensions[evidence.mediaType];
  return extension && /^[0-9a-f-]{36}$/i.test(evidence.id)
    ? `evidence/${evidence.id}.${extension}`
    : null;
}

export function toQaReportMarkdownPackage(report, evidenceFiles = []) {
  if (report.evidences.some(evidence =>
    !packageEvidencePath(evidence) ||
    !evidenceFiles.some(file => validReportEvidence(file, evidence))
  )) {
    throw new Error('No se pudieron incluir todas las evidencias del snapshot.');
  }
  const included = report.evidences
    .map(evidence => ({
      evidence,
      file: evidenceFiles.find(file => validReportEvidence(file, evidence)),
      path: packageEvidencePath(evidence)
    }))
    .filter(item => item.file && item.path);
  const attachments = included.length
    ? [
      '',
      '## Recursos de evidencia incluidos',
      '',
      ...included.flatMap(({ evidence, path }) => [
        evidence.mediaType.startsWith('image/')
          ? `![${markdownText(evidence.fileName)}](${path})`
          : `- [${markdownText(evidence.fileName)}](${path})`,
        `  - SHA-256: \`${markdownText(evidence.sha256)}\``,
        `  - Vinculada a: ${markdownText(evidence.linkedEntityLabel)}`,
        ''
      ])
    ]
    : [];
  const files = [
    ['README.md', `${toQaReportMarkdown(report)}${attachments.length ? `\n${attachments.join('\n')}` : ''}`],
    ...included.map(({ file, path }) => [path, file.bytes])
  ];
  return createZip(files);
}

function xmlEscape(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function xmlParagraph(text, style = '') {
  const paragraphStyle = style
    ? `<w:pPr><w:pStyle w:val="${style}"/><w:spacing w:before="120" w:after="100" w:line="300" w:lineRule="auto"/></w:pPr>`
    : '<w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr>';
  return `<w:p>${paragraphStyle}<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
}

function xmlTable(rows) {
  const columnCount = Math.max(1, rows[0]?.length ?? 1);
  const columnWidth = Math.floor(10080 / columnCount);
  const grid = Array.from({ length: columnCount }, () =>
    `<w:gridCol w:w="${columnWidth}"/>`
  ).join('');
  const tableRows = rows.map((row, rowIndex) =>
    `<w:tr><w:trPr><w:cantSplit/>${rowIndex === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${row.map(cell => {
      const header = rowIndex === 0;
      const paragraph = `<w:p><w:pPr><w:spacing w:after="70" w:line="260" w:lineRule="auto"/></w:pPr><w:r><w:rPr>${header ? '<w:b/>' : ''}<w:sz w:val="18"/><w:color w:val="${header ? 'F6D487' : '2B2638'}"/></w:rPr><w:t xml:space="preserve">${xmlEscape(cell)}</w:t></w:r></w:p>`;
      return `<w:tc><w:tcPr><w:tcW w:w="${columnWidth}" w:type="dxa"/><w:tcMar><w:top w:w="90" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tcMar>${header ? '<w:shd w:fill="392D49"/>' : ''}</w:tcPr>${paragraph}</w:tc>`;
    }).join('')}</w:tr>`
  ).join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="10080" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${tableRows}</w:tbl>`;
}

function xmlPageBreak() {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

function xmlPageNumberField(instruction) {
  return `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
}

function pngDimensions(bytes) {
  if (
    bytes.length < 24 ||
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2 || offset + segmentLength + 2 > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      const height = bytes.readUInt16BE(offset + 5);
      const width = bytes.readUInt16BE(offset + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += segmentLength + 2;
  }
  return null;
}

function xmlPictureParagraph(relationshipId, name, { width, height }) {
  const maxWidth = 5.9 * 914400;
  const maxHeight = 7 * 914400;
  const scale = Math.min(maxWidth / (width * 9525), maxHeight / (height * 9525), 1);
  const cx = Math.round(width * 9525 * scale);
  const cy = Math.round(height * 9525 * scale);
  const drawingId = relationshipId.replace('rIdImage', '');
  return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="180"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${drawingId}" name="${xmlEscape(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${drawingId}" name="${xmlEscape(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(files) {
  const localRecords = [];
  const centralRecords = [];
  let offset = 0;
  for (const [fileName, fileContents] of files) {
    const name = Buffer.from(fileName, 'utf8');
    const body = Buffer.isBuffer(fileContents)
      ? fileContents
      : Buffer.from(fileContents, 'utf8');
    const checksum = crc32(body);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    localRecords.push(local, body);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centralRecords.push(central);
    offset += local.length + body.length;
  }
  const centralDirectory = Buffer.concat(centralRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localRecords, centralDirectory, end]);
}

export function toQaReportDocx(report, evidenceFiles = []) {
  const snapshot = report.snapshot;
  const imageParts = [];
  const imageRelationships = [];
  const paragraphs = [
    xmlParagraph(report.title || 'Informe técnico QA', 'Title'),
    xmlParagraph('INFORME TÉCNICO DE ASEGURAMIENTO DE CALIDAD', 'Subtitle'),
    xmlParagraph(snapshot.project.name, 'Subtitle'),
    xmlParagraph(`Documento ${report.id} · Versión ${report.version} · ${readableDate(snapshot.generatedAt)}`),
    xmlParagraph(`Elaborado por ${report.createdBy} · ${REPORT_BRAND}`),
    xmlPageBreak(),
    xmlParagraph('1. Identificación del proyecto', 'Heading1'),
    xmlTable([
      ['Dato', 'Valor'],
      ['Organización', snapshot.project.organization],
      ['Ambiente', snapshot.project.environment],
      ['Versión de software', snapshot.project.softwareVersion],
      ['Ciclo', snapshot.project.cycle],
      ['Responsable QA', snapshot.project.qaLead],
      ['Estado documental', reportLabel(report.status)]
    ]),
    xmlParagraph('2. Resumen ejecutivo', 'Heading1'),
    xmlParagraph(`Requisitos: ${snapshot.summary.requirements}; aprobados: ${snapshot.summary.approvedRequirements}.`),
    xmlParagraph(`Casos activos: ${snapshot.summary.activeCases}; ejecutados: ${snapshot.summary.executedCases}; pendientes: ${snapshot.summary.pendingCases}.`),
    xmlParagraph(`Resultados manuales: ${snapshot.summary.passedCases} aprobados, ${snapshot.summary.failedCases} fallidos, ${snapshot.summary.blockedCases} bloqueados.`),
    xmlParagraph(`Defectos registrados: ${snapshot.summary.defects}; abiertos: ${snapshot.summary.openDefects}.`),
    xmlParagraph(`Ejecuciones Postman vinculadas disponibles: ${snapshot.summary.postmanRuns}.`),
    xmlParagraph('3. Requisitos y criterios de aceptación', 'Heading1')
  ];
  for (const requirement of snapshot.requirements) {
    paragraphs.push(xmlParagraph(`${requirement.key} · ${requirement.title} [${reportLabel(requirement.status)}]`, 'Heading2'));
    paragraphs.push(xmlParagraph(requirement.description));
    for (const criterion of requirement.acceptanceCriteria) {
      paragraphs.push(xmlParagraph(`Criterio: ${criterion}`));
    }
  }
  paragraphs.push(xmlParagraph('4. Casos manuales, resultados y retesting', 'Heading1'));
  for (const testCase of snapshot.testCases) {
    paragraphs.push(xmlParagraph(`${testCase.key} · ${testCase.title} [${reportLabel(testCase.status)}]`, 'Heading2'));
    paragraphs.push(xmlParagraph(`Precondiciones: ${testCase.preconditions || 'No especificadas'}`));
    paragraphs.push(xmlParagraph(`Requisitos vinculados: ${testCase.requirementKeys.join(', ') || 'Sin vincular'}`));
    for (const [index, step] of testCase.steps.entries()) {
      paragraphs.push(xmlParagraph(`Paso ${index + 1}: ${step}`));
    }
    paragraphs.push(xmlParagraph(`Resultado esperado: ${testCase.expected}`));
    if (testCase.executions.length === 0) {
      paragraphs.push(xmlParagraph('Ejecuciones: No disponible.'));
    } else {
      paragraphs.push(xmlTable([
        ['Resultado', 'Ejecutor', 'Fecha', 'Observado'],
        ...testCase.executions.map(run => [
          run.outcome,
          run.executedBy,
          readableDate(run.executedAt),
          `${run.actualResult || 'No registrado'}${run.retestOf ? ` · Retesting de ${reportLabel(run.retestOf.outcome)} (${readableDate(run.retestOf.executedAt)})` : ''}`
        ])
      ]));
    }
  }
  paragraphs.push(xmlParagraph('5. Ejecuciones API (Postman)', 'Heading1'));
  if (snapshot.apiRuns.length === 0) {
    paragraphs.push(xmlParagraph('No hay ejecuciones Postman vinculadas.'));
  }
  for (const run of snapshot.apiRuns) {
    if (!run.result) {
      paragraphs.push(xmlParagraph(`Ejecución ${run.historyExecutionId}: no disponible en el historial.`));
      continue;
    }
    paragraphs.push(xmlParagraph(`${run.result.collectionName} · ${reportLabel(run.result.status)} · ${readableDate(run.result.executedAt)}`, 'Heading2'));
    paragraphs.push(xmlParagraph(`Solicitudes: ${run.result.requests}; assertions: ${run.result.assertions}; aprobadas: ${run.result.passed}; fallidas: ${run.result.failed}; duración: ${run.result.durationMs} ms.`));
    paragraphs.push(xmlParagraph(`Casos relacionados: ${run.linkedTestCases.map(item => item?.key ?? 'No disponible').join(', ') || 'No disponible'}.`));
    for (const request of run.result.requestResults) {
      paragraphs.push(xmlParagraph(`${request.method} ${request.name} · ${reportLabel(request.status)} · HTTP ${request.statusCode ?? 'No disponible'} · ${request.durationMs ?? 'No disponible'} ms`));
      for (const assertion of request.assertions) {
        paragraphs.push(xmlParagraph(`Assertion: ${assertion.name} · ${reportLabel(assertion.status)}`));
      }
      for (const error of request.errors) {
        paragraphs.push(xmlParagraph(`Error disponible: código ${error.code ?? 'No disponible'}`));
      }
    }
  }
  paragraphs.push(xmlParagraph('6. Defectos', 'Heading1'));
  for (const defect of snapshot.defects) {
    paragraphs.push(xmlParagraph(`${defect.key} · ${defect.title} · ${reportLabel(defect.status)} · Severidad ${reportLabel(defect.severity)}`, 'Heading2'));
    paragraphs.push(xmlParagraph(`Resumen: ${defect.description}`));
    paragraphs.push(xmlParagraph(`Pasos de reproducción: ${defect.reproductionSteps || 'No registrados.'}`));
    paragraphs.push(xmlParagraph(`Resultado esperado: ${defect.expectedResult || 'No registrado.'}`));
    paragraphs.push(xmlParagraph(`Resultado observado: ${defect.observedResult || 'No registrado.'}`));
    paragraphs.push(xmlParagraph(`Requisitos: ${defect.requirementKeys.join(', ') || 'Sin vincular'} · Casos: ${defect.testCaseKeys.join(', ') || 'Sin vincular'}`));
  }
  paragraphs.push(xmlParagraph('7. Evidencias y referencias', 'Heading1'));
  if (snapshot.evidences.length === 0) {
    paragraphs.push(xmlParagraph('No se adjuntaron evidencias.'));
  }
  for (const evidence of snapshot.evidences) {
    paragraphs.push(xmlParagraph(`${evidence.fileName} · ${evidence.mediaType} · ${evidence.sizeBytes} bytes · Vinculada a ${evidence.linkedEntityLabel} · SHA-256 ${evidence.sha256} · ${readableDate(evidence.uploadedAt)}`));
    if (!['image/png', 'image/jpeg'].includes(evidence.mediaType)) continue;
    const file = evidenceFiles.find(candidate =>
      validReportEvidence(candidate, evidence)
    );
    if (!file) continue;
    const dimensions = evidence.mediaType === 'image/png'
      ? pngDimensions(file.bytes)
      : jpegDimensions(file.bytes);
    if (!dimensions) {
      throw new Error('Una imagen del snapshot no tiene dimensiones válidas para DOCX.');
    }
    const index = imageParts.length;
    const extension = evidence.mediaType === 'image/png' ? 'png' : 'jpg';
    const relationshipId = `rIdImage${index + 1}`;
    imageRelationships.push(
      `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/evidence-${index}.${extension}"/>`
    );
    imageParts.push([`word/media/evidence-${index}.${extension}`, file.bytes]);
    paragraphs.push(xmlPictureParagraph(relationshipId, evidence.fileName, dimensions));
  }
  paragraphs.push(xmlParagraph('8. Matriz de trazabilidad', 'Heading1'));
  paragraphs.push(xmlTable([
    ['Requisito', 'Casos vinculados', 'Defectos vinculados'],
    ...snapshot.requirements.map(requirement => [
      `${requirement.key} · ${requirement.title}`,
      snapshot.testCases.filter(testCase =>
        testCase.requirementKeys.includes(requirement.key)
      ).map(testCase => `${testCase.key} · ${testCase.title}`).join('; ') || 'Sin casos vinculados',
      snapshot.defects.filter(defect =>
        defect.requirementKeys.includes(requirement.key)
      ).map(defect => `${defect.key} · ${reportLabel(defect.status)}`).join('; ') || 'Sin defectos vinculados'
    ])
  ]));
  paragraphs.push(xmlParagraph('9. Exclusiones', 'Heading1'));
  for (const exclusion of snapshot.exclusions) paragraphs.push(xmlParagraph(exclusion));
  if (snapshot.exclusions.length === 0) paragraphs.push(xmlParagraph('No se declararon exclusiones.'));
  paragraphs.push(xmlParagraph('10. Riesgos y limitaciones', 'Heading1'));
  for (const limitation of snapshot.limitations) paragraphs.push(xmlParagraph(limitation));
  paragraphs.push(xmlParagraph('11. Conclusiones', 'Heading1'));
  paragraphs.push(xmlParagraph(snapshot.conclusion));
  paragraphs.push(xmlParagraph('Recomendaciones', 'Heading2'));
  if (snapshot.recommendations?.length) {
    for (const recommendation of snapshot.recommendations) {
      paragraphs.push(xmlParagraph(recommendation, 'ListParagraph'));
    }
  } else {
    paragraphs.push(xmlParagraph('No se registraron recomendaciones.'));
  }
  paragraphs.push(xmlParagraph('12. Estado documental y aprobación humana', 'Heading1'));
  paragraphs.push(xmlParagraph(`Estado actual: ${reportLabel(report.status)}. La generación de este documento no equivale a aprobación.`));
  for (const review of report.reviews) {
    paragraphs.push(xmlParagraph(`${reportLabel(review.decision)} · ${review.reviewer} · ${readableDate(review.decidedAt)}${review.comments ? ` · ${review.comments}` : ''}`));
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${paragraphs.join('')}<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1220" w:right="1080" w:bottom="1220" w:left="1080" w:header="500" w:footer="500"/></w:sectPr></w:body></w:document>`;
  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="right"/><w:pBdr><w:bottom w:val="single" w:sz="5" w:space="5" w:color="B78124"/></w:pBdr></w:pPr><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="655A70"/></w:rPr><w:t>TESTPILOT AI · INFORME TÉCNICO QA</w:t></w:r></w:p></w:hdr>`;
  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/><w:pBdr><w:top w:val="single" w:sz="5" w:space="5" w:color="D4D0DA"/></w:pBdr></w:pPr><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="655A70"/></w:rPr><w:t>${REPORT_BRAND} · Página </w:t></w:r>${xmlPageNumberField(' PAGE ')}<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="655A70"/></w:rPr><w:t> de </w:t></w:r>${xmlPageNumberField(' NUMPAGES ')}</w:p></w:ftr>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="140" w:line="300" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/><w:sz w:val="20"/><w:color w:val="2B2638"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="1600" w:after="420" w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="8D6E2F"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="260"/></w:pPr><w:rPr><w:sz w:val="24"/><w:color w:val="655A70"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="380" w:after="180"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="8D6E2F"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="342C4A"/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="B9A46A"/><w:left w:val="single" w:sz="4" w:color="B9A46A"/><w:bottom w:val="single" w:sz="4" w:color="B9A46A"/><w:right w:val="single" w:sz="4" w:color="B9A46A"/><w:insideH w:val="single" w:sz="4" w:color="D4D0DA"/><w:insideV w:val="single" w:sz="4" w:color="D4D0DA"/></w:tblBorders></w:tblPr></w:style></w:styles>`;
  const imageTypes = [
    ...(imageParts.some(([name]) => name.endsWith('.png')) ? ['<Default Extension="png" ContentType="image/png"/>'] : []),
    ...(imageParts.some(([name]) => name.endsWith('.jpg')) ? ['<Default Extension="jpg" ContentType="image/jpeg"/>'] : [])
  ].join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${imageTypes}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`;
  const relationships = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRelationships = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${imageRelationships.join('')}</Relationships>`;
  return createZip([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', relationships],
    ['word/document.xml', documentXml],
    ['word/styles.xml', stylesXml],
    ['word/_rels/document.xml.rels', documentRelationships],
    ['word/header1.xml', headerXml],
    ['word/footer1.xml', footerXml],
    ...imageParts
  ]);
}
