export const rootRoute = '/(tabs)/cook' as const;

export const tabRoutes = [
  { name: 'cook', title: 'Cook' },
  { name: 'recipes', title: 'Recipes' },
  { name: 'pantry', title: 'Pantry' },
  { name: 'profile', title: 'Profile' },
] as const;
