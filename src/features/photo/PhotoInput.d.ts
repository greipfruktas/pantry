import type { ReactElement } from 'react';

import type { IngredientInput } from '@/src/domain/ingredients';

export interface PhotoInputProps {
  onConfirmed: (items: IngredientInput[]) => void;
}

export declare function PhotoInput(props: PhotoInputProps): ReactElement | null;
