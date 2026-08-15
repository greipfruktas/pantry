import assert from 'node:assert/strict';
import config from './deno.json' with { type: 'json' };

const deno = (globalThis as typeof globalThis & {
  Deno: { test(name: string, callback: () => void): void };
}).Deno;

deno.test('pins every bare package imported by production Edge Functions', () => {
  assert.deepEqual(config.imports, {
    '@supabase/supabase-js': 'npm:@supabase/supabase-js@2.112.2',
    'fast-png': 'npm:fast-png@8.0.0',
    'fflate': 'npm:fflate@0.8.3',
    'jpeg-js': 'npm:jpeg-js@0.4.4',
    'zod': 'npm:zod@3.25.76',
  });
});
