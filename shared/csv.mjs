export function escapeCsvCell(value) {
  const text = String(value ?? '');
  const safe =
    /^[\s]*[=+@\-]/.test(text) ||
    /^[\t\r\n]/.test(text)
      ? `'${text}`
      : text;

  return `"${safe.replaceAll('"', '""')}"`;
}
