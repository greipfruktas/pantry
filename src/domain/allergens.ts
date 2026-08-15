import { normalizeIngredientName } from './ingredients.ts';

const ALLERGEN_ALIASES: Readonly<Record<string, readonly string[]>> = {
  egg: ['egg', 'eggs', 'mayonnaise'],
  fish: ['fish', 'anchovy', 'cod', 'salmon', 'tuna'],
  milk: ['milk', 'dairy', 'butter', 'cheese', 'cream', 'casein', 'ghee', 'whey', 'yogurt', 'yoghurt'],
  peanut: ['peanut', 'peanuts', 'groundnut', 'groundnuts'],
  sesame: ['sesame', 'tahini'],
  shellfish: ['shellfish', 'crab', 'lobster', 'prawn', 'prawns', 'shrimp'],
  soy: ['soy', 'soya', 'tofu', 'tempeh'],
  'tree nuts': [
    'tree nut', 'tree nuts', 'almond', 'almonds', 'brazil nut', 'brazil nuts', 'cashew', 'cashews',
    'hazelnut', 'hazelnuts', 'macadamia', 'pecan', 'pecans', 'pistachio', 'pistachios', 'walnut', 'walnuts',
  ],
  wheat: ['wheat', 'bread', 'couscous', 'flour', 'pasta', 'semolina', 'seitan'],
};

function containsTerm(value: string, term: string): boolean {
  return (` ${value.replace(/[^\p{L}\p{N}]+/gu, ' ')} `).includes(` ${term} `);
}

export function ingredientMatchesAllergen(ingredientName: string, allergenName: string): boolean {
  const ingredient = normalizeIngredientName(ingredientName);
  const allergen = normalizeIngredientName(allergenName);
  const canonical = Object.entries(ALLERGEN_ALIASES).find(([name, aliases]) => (
    name === allergen || aliases.includes(allergen)
  ));
  const terms = canonical ? canonical[1] : [allergen];
  return terms.some((term) => containsTerm(ingredient, term));
}
