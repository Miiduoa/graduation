import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ORAL_EXAM_PLAY_DEFAULT,
  ORAL_EXAM_STORAGE_KEY,
  emptyOralExamPlayState,
  type OralExamPlayState,
} from '@campus/shared/src/oralExamDemo';

// This storage key is shared by all screen instances. Queue both reads and writes
// here so navigating away and back cannot bypass a pending write.
let operationTail = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = operationTail.then(operation);
  operationTail = result.then(() => undefined, () => undefined);
  return result;
}

export function readOralExamPlayState(): Promise<OralExamPlayState> {
  return enqueue(async () => {
    try {
      const raw = await AsyncStorage.getItem(ORAL_EXAM_STORAGE_KEY);
      if (!raw) return emptyOralExamPlayState();
      return { ...ORAL_EXAM_PLAY_DEFAULT, ...(JSON.parse(raw) as Partial<OralExamPlayState>) };
    } catch {
      return emptyOralExamPlayState();
    }
  });
}

export async function writeOralExamPlayState(next: OralExamPlayState): Promise<void> {
  const snapshot = JSON.stringify(next);
  await enqueue(() => AsyncStorage.setItem(ORAL_EXAM_STORAGE_KEY, snapshot));
}
