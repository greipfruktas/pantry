import { describe, expect, it } from 'vitest';
import { rootRoute, tabRoutes } from './routes';

describe('tabRoutes', () => {
  it('keeps Cook first and exposes four destinations', () => {
    expect(tabRoutes.map((route) => route.name)).toEqual(['cook', 'recipes', 'pantry', 'profile']);
  });

  it('routes the public root into the authenticated tab entry', () => {
    expect(rootRoute).toBe('/(tabs)/cook');
  });
});
