const URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;
const BEARER_PATTERN = /\bBearer\s+[^\s,;]+/gi;
const SECRET_ASSIGNMENT_PATTERN =
  /\b(authorization|access[_ -]?token|refresh[_ -]?token|token|api[_ -]?key|secret|password|passwd|credential)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+(?:\s+[^\s,;]+)?)/gi;

export function sanitizeReportText(value, maxLength = 240) {
  if (typeof value !== 'string') {
    throw new Error('El texto del reporte no es válido.');
  }

  return value
    .replace(URL_PATTERN, '[URL redacted]')
    .replace(BEARER_PATTERN, 'Bearer [redacted]')
    .replace(
      SECRET_ASSIGNMENT_PATTERN,
      (_match, field) => `${field}: [redacted]`
    )
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, maxLength);
}
