// Entry point of the single-file executable (built by tools/build-exe.mjs): the SDL shell, looking for
// the game files in a game folder next to the executable, and keeping the console window open on Windows when
// something goes wrong so the message can be read.
import path from 'node:path';
import { main } from '../src/sdl.js';

const exeDir = path.dirname(process.execPath);

async function fatal(msg) {
  console.error(msg);
  if (process.platform === 'win32' && process.stdin.isTTY) {
    console.error('\nPress Enter to close this window.');
    process.stdin.resume();
    await new Promise(r => process.stdin.once('data', r));
  }
  process.exit(1);
}

process.on('uncaughtException', err => fatal(err && err.stack || String(err)));
process.on('unhandledRejection', err => fatal(err && err.stack || String(err)));

// game files: the folder or zip given as an argument, else game\ beside the executable (or in the folder
// it is started from), else the executable's own folder
main({ dirs: [exeDir], fatal });
