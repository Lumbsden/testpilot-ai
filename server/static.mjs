import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve, sep } from 'node:path';

const distributionDirectory = resolve(
  fileURLToPath(new URL('../dist/', import.meta.url))
);
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2']
]);

export async function serveStatic(
  request,
  response,
  { directory = distributionDirectory } = {}
) {
  if (!['GET', 'HEAD'].includes(request.method || '')) return false;
  const rawPath = (request.url || '/').split(/[?#]/, 1)[0];
  if (/(?:^|\/)(?:\.{2}|%2e%2e)(?:\/|$)/i.test(rawPath) ||
      rawPath.includes('\\')) {
    response.writeHead(404).end();
    return true;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(
      request.url || '/',
      'http://127.0.0.1'
    ).pathname);
  } catch {
    response.writeHead(400).end();
    return true;
  }

  if (pathname.startsWith('/api/')) return false;
  if (pathname.includes('\\') || pathname.split('/').includes('..')) {
    response.writeHead(404).end();
    return true;
  }

  const root = resolve(directory);
  let target = resolve(root, `.${pathname}`);
  if (!target.startsWith(`${root}${sep}`) && target !== root) {
    response.writeHead(404).end();
    return true;
  }

  if (pathname.endsWith('/')) target = resolve(target, 'index.html');

  let contents;
  try {
    contents = await readFile(target);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EISDIR') {
      response.writeHead(500).end();
      return true;
    }

    if (!request.headers.accept?.includes('text/html')) {
      return false;
    }

    try {
      target = resolve(root, 'index.html');
      contents = await readFile(target);
    } catch (fallbackError) {
      if (fallbackError.code === 'ENOENT') return false;
      response.writeHead(500).end();
      return true;
    }
  }

  const extension = extname(target).toLowerCase();
  response.writeHead(200, {
    'Content-Type': contentTypes.get(extension) || 'application/octet-stream',
    'Cache-Control': extension === '.html'
      ? 'no-cache'
      : 'public, max-age=31536000, immutable',
    'Content-Length': contents.length
  });
  response.end(request.method === 'HEAD' ? undefined : contents);
  return true;
}
