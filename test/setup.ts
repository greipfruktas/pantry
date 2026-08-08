import { afterAll, beforeAll, vi } from 'vitest';

const originalConsoleError = console.error.bind(console);
let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((message?: unknown, ...args: unknown[]) => {
    if (
      typeof message === 'string' &&
      message.startsWith('react-test-renderer is deprecated.')
    ) {
      return;
    }

    originalConsoleError(message, ...args);
  });
});

afterAll(() => {
  consoleErrorSpy.mockRestore();
});
