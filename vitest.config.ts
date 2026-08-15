import { configDefaults, defineConfig } from 'vitest/config';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      '@': dirname(fileURLToPath(import.meta.url)),
      'react-native': 'react-native-web',
    },
    extensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
  },
  test: {
    deps: {
      optimizer: {
        ssr: {
          enabled: true,
          include: ['@testing-library/react-native'],
        },
      },
    },
    environment: 'node',
    exclude: [...configDefaults.exclude, 'supabase/functions/deno-config.test.ts'],
    globals: true,
    include: ['**/*.test.ts', '**/*.test.tsx'],
    setupFiles: ['./test/setup.ts'],
    server: {
      deps: {
        inline: ['@testing-library/react-native'],
      },
    },
  },
});
