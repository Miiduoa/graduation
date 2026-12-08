import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@campus/shared': path.resolve(import.meta.dirname, '../../packages/shared'),
      // 走 monorepo 根的 hoisted node_modules（pnpm-workspace.yaml: nodeLinker: hoisted）
      react: path.resolve(import.meta.dirname, '../../node_modules/react'),
      'react/jsx-runtime': path.resolve(
        import.meta.dirname,
        '../../node_modules/react/jsx-runtime.js',
      ),
      'react/jsx-dev-runtime': path.resolve(
        import.meta.dirname,
        '../../node_modules/react/jsx-dev-runtime.js',
      ),
      'react-dom': path.resolve(import.meta.dirname, '../../node_modules/react-dom'),
      'react-dom/client': path.resolve(
        import.meta.dirname,
        '../../node_modules/react-dom/client.js',
      ),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      '../../deploy/edge-relay/src/**/*.test.ts',
      '../../deploy/supabase-relay/**/*.test.ts',
    ],
  },
});
