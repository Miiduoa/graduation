import { doc, getDocFromServer } from 'firebase/firestore';
import { readLibraryLoanNotice } from '@campus/shared/src/libraryLoanNotice';
import { getDb } from '../firebase';

export function loadLibraryLoanNotice(
  uid: string,
  selectedSchoolId: string,
  sourceSchoolId: string | undefined,
  loanId: string,
) {
  return readLibraryLoanNotice(
    uid,
    selectedSchoolId,
    sourceSchoolId,
    loanId,
    async (school, id) => {
      const snapshot = await getDocFromServer(doc(getDb(), 'schools', school, 'libraryLoans', id));
      return snapshot.data();
    },
  );
}
