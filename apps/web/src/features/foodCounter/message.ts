import { NuniError } from '@campus/shared/src/nuni';
import { foodCounterErrorText } from '@/lib/foodCounter/types';

export function foodCounterMessage(error: unknown): string {
  return foodCounterErrorText(error instanceof NuniError ? error.code : '');
}
