import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      'react-native': 'react-native-web',
    },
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
