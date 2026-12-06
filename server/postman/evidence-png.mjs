import { deflateSync } from 'node:zlib';
import { sanitizeReportText } from './sanitize.mjs';

const WIDTH = 1400;
const SCALE = 2;
const LINE_HEIGHT = 24;
const MARGIN = 48;
const FONT = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00110', '00110'],
  ',': ['00000', '00000', '00000', '00000', '00110', '00110', '00100'],
  ':': ['00000', '00110', '00110', '00000', '00110', '00110', '00000'],
  ';': ['00000', '00110', '00110', '00000', '00110', '00110', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  '%': ['11001', '11010', '00100', '01000', '10110', '00110', '00000'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  '=': ['00000', '11111', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '*': ['00000', '10101', '01110', '11111', '01110', '10101', '00000']
};
const COLORS = {
  background: [18, 15, 25, 255],
  panel: [35, 29, 52, 255],
  border: [113, 88, 52, 255],
  text: [239, 232, 247, 255],
  muted: [174, 163, 190, 255],
  gold: [221, 175, 85, 255],
  passed: [81, 194, 139, 255],
  failed: [239, 105, 117, 255],
  warning: [240, 171, 90, 255]
};

function safeText(value, maxLength = 180) {
  return sanitizeReportText(value, maxLength)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^ -~]/g, '?')
    .toUpperCase();
}

function safeEndpoint(raw) {
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== raw
  ) {
    throw new Error('La evidencia solo admite destinos locales saneados.');
  }
  const path = url.pathname
    .split('/')
    .map(segment => /^[A-Za-z0-9_-]{32,}$/.test(segment) ? '[ID]' : segment)
    .join('/');
  return safeText(`${url.hostname}:${url.port}${path}`, 180);
}

function lineCount(request, errors) {
  return 3 +
    Math.min(request.assertions.length, 8) +
    Math.min(errors.length, 3);
}

function imageHeight(records) {
  return 290 + records.reduce((height, record) =>
    height + 104 + lineCount(record.request, record.request.errors) * LINE_HEIGHT,
  0);
}

function rectangle(pixels, width, height, x, y, rectWidth, rectHeight, color) {
  const startX = Math.max(0, Math.floor(x));
  const endX = Math.min(width, Math.ceil(x + rectWidth));
  const startY = Math.max(0, Math.floor(y));
  const endY = Math.min(height, Math.ceil(y + rectHeight));
  for (let row = startY; row < endY; row += 1) {
    let offset = (row * width + startX) * 4;
    for (let column = startX; column < endX; column += 1) {
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = color[3];
      offset += 4;
    }
  }
}

function drawText(pixels, width, height, text, x, y, color, maximum = 92) {
  const value = safeText(text).slice(0, maximum);
  let cursorX = x;
  for (const character of value) {
    const glyph = FONT[character] ?? FONT['?'];
    for (let row = 0; row < glyph.length; row += 1) {
      for (let column = 0; column < glyph[row].length; column += 1) {
        if (glyph[row][column] === '1') {
          rectangle(
            pixels,
            width,
            height,
            cursorX + column * SCALE,
            y + row * SCALE,
            SCALE,
            SCALE,
            color
          );
        }
      }
    }
    cursorX += 7 * SCALE;
  }
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), 8 + data.length);
  return chunk;
}

function encodePng(width, height, pixels) {
  const scanlines = Buffer.alloc(height * (width * 4 + 1));
  const stride = width * 4;
  for (let row = 0; row < height; row += 1) {
    const target = row * (stride + 1);
    scanlines[target] = 0;
    pixels.copy(scanlines, target + 1, row * stride, (row + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

export function createPostmanEvidencePng({ record, collection }) {
  if (
    !record ||
    typeof record.id !== 'string' ||
    !Number.isFinite(Date.parse(record.executedAt)) ||
    !Array.isArray(record.requestResults) ||
    !collection ||
    typeof collection.name !== 'string' ||
    !Array.isArray(collection.requests) ||
    collection.requests.length !== record.requestResults.length ||
    collection.requests.length < 1 ||
    collection.requests.length > 20
  ) {
    throw new Error('Los datos para la evidencia Postman no cumplen el esquema.');
  }

  const rows = record.requestResults.map((request, index) => {
    const configured = collection.requests[index];
    if (
      !configured ||
      typeof configured.name !== 'string' ||
      typeof configured.url !== 'string' ||
      request.name !== configured.name ||
      request.method !== 'GET' ||
      !['passed', 'assertion-failed', 'transport-error', 'error'].includes(request.status)
    ) {
      throw new Error('Una solicitud de la evidencia Postman no coincide con su configuración.');
    }
    return {
      request,
      endpoint: safeEndpoint(configured.url)
    };
  });
  const height = imageHeight(rows);
  const pixels = Buffer.alloc(WIDTH * height * 4);
  rectangle(pixels, WIDTH, height, 0, 0, WIDTH, height, COLORS.background);
  rectangle(pixels, WIDTH, height, MARGIN, 32, WIDTH - MARGIN * 2, 2, COLORS.border);
  drawText(pixels, WIDTH, height, 'TESTPILOT AI - POSTMAN CLI QA EVIDENCE', MARGIN, 54, COLORS.gold);
  drawText(pixels, WIDTH, height, 'GENERATED EVIDENCE - NOT AN ORIGINAL POSTMAN SCREENSHOT', MARGIN, 82, COLORS.muted);
  drawText(pixels, WIDTH, height, `COLLECTION: ${safeText(collection.name, 120)}`, MARGIN, 120, COLORS.text);
  drawText(pixels, WIDTH, height, `RUN: ${record.id}`, MARGIN, 148, COLORS.text);
  drawText(pixels, WIDTH, height, `EXECUTED: ${record.executedAt} UTC`, MARGIN, 176, COLORS.text);
  drawText(pixels, WIDTH, height, `STATUS: ${record.status}  REQUESTS: ${record.requests}  ASSERTIONS: ${record.assertions}  PASSED: ${record.passed}  FAILED: ${record.failed}`, MARGIN, 204, COLORS.gold);
  drawText(pixels, WIDTH, height, 'EVIDENCIA GENERADA POR TESTPILOT AI A PARTIR DE POSTMAN CLI', MARGIN, 240, COLORS.muted);

  let y = 274;
  for (const [index, row] of rows.entries()) {
    const request = row.request;
    const errors = request.errors.slice(0, 3);
    const heightForCard = 86 + lineCount(request, errors) * LINE_HEIGHT;
    rectangle(pixels, WIDTH, height, MARGIN, y, WIDTH - MARGIN * 2, heightForCard, COLORS.panel);
    rectangle(
      pixels,
      WIDTH,
      height,
      MARGIN,
      y,
      4,
      heightForCard,
      request.status === 'passed'
        ? COLORS.passed
        : request.status === 'transport-error'
          ? COLORS.warning
          : COLORS.failed
    );
    drawText(pixels, WIDTH, height, `${index + 1}. GET ${row.endpoint}`, MARGIN + 18, y + 14, COLORS.text);
    drawText(
      pixels,
      WIDTH,
      height,
      `RESULT: ${request.status}  HTTP: ${request.statusCode ?? 'NO RESPONSE'}  DURATION: ${request.durationMs ?? 'N/A'} MS`,
      MARGIN + 18,
      y + 42,
      request.status === 'passed' ? COLORS.passed : COLORS.failed
    );
    let lineY = y + 72;
    for (const assertion of request.assertions.slice(0, 8)) {
      const assertionColor = assertion.status === 'passed'
        ? COLORS.passed
        : assertion.status === 'failed'
          ? COLORS.failed
          : COLORS.muted;
      drawText(
        pixels,
        WIDTH,
        height,
        `ASSERTION ${assertion.status}: ${assertion.name}`,
        MARGIN + 18,
        lineY,
        assertionColor
      );
      lineY += LINE_HEIGHT;
    }
    for (const error of errors) {
      drawText(
        pixels,
        WIDTH,
        height,
        `ERROR CODE: ${error.code ?? 'NOT AVAILABLE'}`,
        MARGIN + 18,
        lineY,
        COLORS.warning
      );
      lineY += LINE_HEIGHT;
    }
    y += heightForCard + 12;
  }
  return encodePng(WIDTH, height, pixels);
}
