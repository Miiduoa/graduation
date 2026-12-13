/**
 * Official school leave guides, keyed by public school id. A school without an
 * entry gets no 「開啟校方請假」 button (never a guessed link).
 */
const SCHOOL_LEAVE_GUIDES: Readonly<Record<string, { label: string; url: string }>> = {
  pu: {
    label: '查看靜宜學生請假說明',
    url: 'https://osasa.pu.edu.tw/p/412-1063-5627.php?Lang=zh-tw',
  },
};

export function schoolLeaveGuide(schoolId?: string | null): { label: string; url: string } | null {
  return (schoolId && SCHOOL_LEAVE_GUIDES[schoolId]) || null;
}
