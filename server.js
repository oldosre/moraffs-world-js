#!/usr/bin/env node
// Minimal static server.  Serves this project, and your original game files
// under /game/ from the directory given on the command line.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGameDir } from './src/gamedir.js';

const root = path.dirname(fileURLToPath(import.meta.url));
// The game files: the folder named on the command line (or MW_DIR), else ./game, else the current folder.
const found = findGameDir(process.argv[2] || process.env.MW_DIR);
const gameDir = found.dir ?? path.resolve('.');
const port = Number(process.env.PORT || 8080);
// Local machine only unless you ask otherwise (HOST=0.0.0.0 to share on a network).
const host = process.env.HOST || '127.0.0.1';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function findCaseInsensitive(dir, name) {
  try { return fs.readdirSync(dir).find((f) => f.toUpperCase() === name.toUpperCase()); }
  catch { return undefined; }
}

http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); res.end(); return; }
  let file;
  if (url.startsWith('/game/')) {
    const name = path.basename(url);
    const hit = findCaseInsensitive(gameDir, name);
    file = hit && path.join(gameDir, hit);
  } else {
    file = path.join(root, url === '/' ? 'index.html' : url);
    // stay inside the project, and never serve dotfiles such as .git
    if (!file.startsWith(root + path.sep) || path.relative(root, file).split(path.sep).some((s) => s.startsWith('.'))) file = undefined;
  }
  if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}).listen(port, host, () => {
  console.log(`Moraff's World engine: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`);
  console.log(`Game files from: ${gameDir}`);
  if (!found.dir) console.log(`No ${'WORLD.EXE'} found; put your Moraff's World files in ${path.join(root, 'game')} or name the folder:  node server.js /path/to/MW`);
});
