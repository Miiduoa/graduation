import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import process from 'node:process';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = path.join(root, 'artifacts/native-account-design');
const require = createRequire(path.join(root, 'package.json'));
const mobileRequire = createRequire(path.join(root, 'apps/mobile/package.json'));
const { build } = require('esbuild');
const state = 'globalThis.__nativeAccountPreview';
const boundaries = {
  '@expo/vector-icons': 'export const Ionicons = () => null;',
  'expo-haptics': 'export const selectionAsync = async () => {};',
  'expo-crypto': 'export const randomUUID = () => crypto.randomUUID();',
  // Only the native asset loader is replaced; SvgUri parses the original copied SVG files.
  'expo-asset': 'export const useAssets = value => [[{ localUri: value, uri: value }], null];',
  'react-native-safe-area-context': 'import { createContext } from "react"; export const SafeAreaInsetsContext = createContext({ top: 0, bottom: 0, left: 0, right: 0 }); export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });',
  '@react-native-async-storage/async-storage': 'export default { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };',
  '@react-navigation/native': `import { createContext } from 'react'; export const NavigationContext = createContext(null); export const useNavigation = () => ${state}.navigation;`,
  'state/auth': `export const useAuth = () => ${state}.auth;`,
  'state/nuniSession': `export const useNuniSession = () => ${state}.platform; export const useOptionalNuniSession = useNuniSession;`,
  'state/school': 'export const useSchool = () => ({ school: { id: "pu" } });',
  'state/foodPersistence': `export const clearAllFoodPendingForAccount = async () => { throw new Error('No real logout in the preview'); };`,
  'ui/navigationTheme': 'export const useTabBarContentBottomPadding = () => 24;',
  'app/rootNavigation': `export const rootNavigateNested = (...args) => ${state}.navigate(...args); export const rootNavigateNested2 = rootNavigateNested; export const isSchoolNavigationReady = () => true;`,
  'utils/safeNavigate': `export const safeNavigate = (_navigation, ...args) => ${state}.navigate(...args);`,
  'services/assistantPermissions': `export const loadAssistantWritePermissionsState = (...args) => ${state}.loadSchool(...args); export const saveAssistantWritePermissions = (...args) => ${state}.saveSchool(...args);`,
  'services/offline': 'export const getNetworkStatus = () => ({ type: "wifi", isConnected: true, isInternetReachable: true });',
};

await mkdir(output, { recursive: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: [fileURLToPath(new URL('./fixture.tsx', import.meta.url))],
  outdir: output,
  entryNames: 'preview',
  assetNames: 'assets/[name]-[hash]',
  loader: { '.svg': 'file', '.js': 'jsx' },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  jsx: 'automatic',
  metafile: true,
  resolveExtensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'],
  alias: {
    'react-native': path.dirname(mobileRequire.resolve('react-native-web/package.json')),
    'react-native-svg': path.join(path.dirname(mobileRequire.resolve('react-native-svg/package.json')), 'src/index.ts'),
  },
  nodePaths: [path.join(root, 'apps/mobile/node_modules'), path.join(root, 'node_modules')],
  define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"' },
  banner: { js: 'var global = globalThis;' },
  plugins: [{
    name: 'device-and-api-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path: name, resolveDir }) => {
        const absolute = name.startsWith('.') ? path.resolve(resolveDir, name).replace(/\.[jt]sx?$/, '') : '';
        const key = Object.hasOwn(boundaries, name) ? name : Object.keys(boundaries).find(key => absolute.endsWith('/apps/mobile/src/' + key));
        return key ? { path: key, namespace: 'preview-boundary' } : undefined;
      });
      builder.onLoad({ filter: /.*/, namespace: 'preview-boundary' }, ({ path: name }) => ({
        contents: boundaries[name], loader: 'js', resolveDir: root,
      }));
    },
  }],
});

await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%}body{font-family:system-ui,"Noto Sans CJK TC",sans-serif}</style>
</head><body><div id="root"></div><script src="preview.js"></script></body></html>`);
const sources = {};
for (const relative of Object.keys(result.metafile.inputs).filter(file => !file.includes('node_modules/') && !file.startsWith('preview-boundary:') && !file.startsWith('('))) {
  sources[relative] = createHash('sha256').update(await readFile(path.join(root, relative))).digest('hex');
}
await writeFile(path.join(output, 'manifest.json'), JSON.stringify({
  baseCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  generatedAt: new Date().toISOString(), syntheticData: true,
  boundaries: Object.keys(boundaries), sources,
  limits: 'React Native Web only. No native device, live account/API, real navigation, system permission or write-success verification.',
}, null, 2) + '\n');
process.stdout.write(`Built native account preview: ${output}\n`);
