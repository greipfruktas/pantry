import type { IngredientInput } from '@/src/domain/ingredients';

export interface PhotoInputProps {
  onConfirmed: (items: IngredientInput[]) => void;
}

export function PhotoInput(_props: PhotoInputProps): null {
  return null;
}
