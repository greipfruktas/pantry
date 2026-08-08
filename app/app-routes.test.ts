import { describe, expect, it } from 'vitest';
import { tabRoutes } from './routes';

describe('tabRoutes', () => {
  it('keeps Cook first and exposes four destinations', () => {
    expect(tabRoutes.map((route) => route.name)).toEqual(['cook', 'recipes', 'pantry', 'profile']);
  });
});
