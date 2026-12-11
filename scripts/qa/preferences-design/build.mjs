import { createRequire } from 'node:module';
import { log } from 'node:console';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { URL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = path.join(root, 'artifacts/preferences-design');
const require = createRequire(path.join(root, 'package.json'));
const mobileRequire = createRequire(path.join(root, 'apps/mobile/package.json'));
const { build } = require('esbuild');

// Only device boundaries are replaced. Preference screens, shared UI, state and
// persistence ordering are imported directly from the mobile application.
const boundaries = {
  '@expo/vector-icons': 'export const Ionicons = () => null;',
  'expo-haptics': 'export const selectionAsync = async () => {};',
  'react-native-safe-area-context': 'export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });',
  '@react-native-async-storage/async-storage': 'export default { getItem: async k => localStorage.getItem(k), setItem: async (k, v) => localStorage.setItem(k, v), removeItem: async k => localStorage.removeItem(k) };',
};

await mkdir(output, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: [fileURLToPath(new URL('./fixture.tsx', import.meta.url))],
  outfile: path.join(output, 'preview.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  jsx: 'automatic',
  alias: { 'react-native': path.dirname(mobileRequire.resolve('react-native-web/package.json')) },
  nodePaths: [path.join(root, 'apps/mobile/node_modules'), path.join(root, 'node_modules')],
  define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"' },
  banner: { js: 'var global = globalThis;' },
  plugins: [{
    name: 'device-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path: name }) =>
        Object.hasOwn(boundaries, name) ? { path: name, namespace: 'device-leaf' } : undefined,
      );
      builder.onLoad({ filter: /.*/, namespace: 'device-leaf' }, ({ path: name }) => ({
        contents: boundaries[name], loader: 'js',
      }));
    },
  }],
});

await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%}body{font-family:system-ui,"Noto Sans CJK TC",sans-serif}</style></head>
<body><div id="root"></div><script src="preview.js"></script></body>
</html>`);
log(`Built preference preview: ${output}`);
