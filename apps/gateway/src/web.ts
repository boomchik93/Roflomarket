import { readFile } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
};

// Serve the built SPA only when explicitly configured, leaving API paths untouched.
export async function serveWeb(req: IncomingMessage, res: ServerResponse, pathname: string, root: string): Promise<boolean> {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || pathname === '/api' || pathname.startsWith('/api/') || pathname === '/health') return false;
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return false; }
  if (decoded.includes('\0') || decoded.includes('\\')) return false;
  const directory = resolve(root);
  const asset = resolve(directory, '.' + decoded);
  const subpath = relative(directory, asset);
  if (subpath === '..' || subpath.startsWith('..' + sep)) return false;
  const path = extname(asset) ? asset : resolve(directory, 'index.html');
  try {
    const body = await readFile(path);
    res.writeHead(200, {
      'content-type': contentTypes[extname(path)] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'ENOENT' || error.code === 'EISDIR')) return false;
    throw error;
  }
}
