// Starts the native window.  It exists only to say what is missing when the optional SDL package is not installed.
let shell;
try { shell = await import('./sdl.js'); }
catch (err) {
  if (err.code === 'ERR_MODULE_NOT_FOUND' && /@kmamal\/sdl/.test(err.message)) {
    console.error('The native window needs the SDL package.  Run  npm install  in this folder first\n(the browser version needs nothing: node server.js).');
    process.exit(1);
  }
  throw err;
}
await shell.main();
