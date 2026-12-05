import { createReadStream, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
};

export function serveStatic(request, response, directory) {
  if (!directory || !['GET', 'HEAD'].includes(request.method)) return false;

  const pathname = new URL(request.url, 'http://localhost').pathname;
  const asset = /^\/assets\/([A-Za-z0-9_.-]+)$/.exec(pathname)?.[1];
  if (pathname !== '/' && (!asset || asset === '.' || asset === '..')) return false;
  const path = asset ? join(directory, 'assets', asset) : join(directory, 'index.html');
  const file = statSync(path, { throwIfNoEntry: false });
  if (!file?.isFile()) return false;
  response.writeHead(200, {
    'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream',
    'Content-Length': file.size,
    'Cache-Control': asset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  if (request.method === 'HEAD') response.end();
  else createReadStream(path).on('error', () => response.destroy()).pipe(response);
  return true;
}
