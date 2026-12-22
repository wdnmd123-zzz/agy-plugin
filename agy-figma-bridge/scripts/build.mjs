import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

const envNodeModules = (process.env.BUILD_NODE_MODULES || '').trim();
const BUILD_NODE_MODULES = envNodeModules
  ? path.resolve(envNodeModules)
  : path.join(PLUGIN_ROOT, 'node_modules');
const req = createRequire(import.meta.url);
const esbuild = req(path.join(BUILD_NODE_MODULES, 'esbuild'));

const serverOut = path.join(PLUGIN_ROOT, 'server', 'index.mjs');
await esbuild.build({
  entryPoints: [path.join(PLUGIN_ROOT, 'server', 'src', 'index.mjs')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  outfile: serverOut,
  nodePaths: [BUILD_NODE_MODULES],
  banner: {
    js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);`,
  },
  minify: true,
  logLevel: 'info',
});

const uiBuild = await esbuild.build({
  entryPoints: [path.join(PLUGIN_ROOT, 'ui', 'src', 'app.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  nodePaths: [BUILD_NODE_MODULES],
  write: false,
  logLevel: 'info',
});

const jsBundle = uiBuild.outputFiles[0].text;
new Function(jsBundle);

const template = fs.readFileSync(path.join(PLUGIN_ROOT, 'ui', 'template.html'), 'utf8');
const safeJs = jsBundle.replace(/<\/script>/gi, '<\\/script>');
const finalHtml = template.replace('<!--__APP_BUNDLE__-->', () => `<script>${safeJs}</script>`);
const htmlBytes = Buffer.byteLength(finalHtml, 'utf8');
if (htmlBytes >= 10 * 1024 * 1024) {
  throw new Error(`UI HTML exceeds 10 MiB limit: ${htmlBytes}`);
}

const uiOut = path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');
fs.mkdirSync(path.dirname(uiOut), { recursive: true });
fs.writeFileSync(uiOut, finalHtml, 'utf8');

console.log(`Server bundle: ${serverOut} (${fs.statSync(serverOut).size} bytes)`);
console.log(`UI HTML bundle: ${uiOut} (${htmlBytes} bytes)`);
