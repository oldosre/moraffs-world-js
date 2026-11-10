#!/usr/bin/env node
// Minimal static server.  Serves this project, and your original game files
// under /game/ from the directory given on the command line.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const gameDir = path.resolve(process.argv[2] || process.env.MW_DIR || '.');
const port = Number(process.env.PORT || 8080);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function findCaseInsensitive(dir, name) {
  try { return fs.readdirSync(dir).find((f) => f.toUpperCase() === name.toUpperCase()); }
  catch { return undefined; }
}

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file;
  if (url.startsWith('/game/')) {
    const name = path.basename(url);
    const hit = findCaseInsensitive(gameDir, name);
    file = hit && path.join(gameDir, hit);
  } else {
    file = path.join(root, url === '/' ? 'index.html' : url);
    if (!file.startsWith(root)) file = undefined;
  }
  if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => {
  console.log(`Moraff's World engine: http://localhost:${port}/`);
  console.log(`Game files from: ${gameDir}`);
});
