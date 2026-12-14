# Development notes for nuni

Read `docs/design/CAMPUS_ONE_INTERFACE.md` before changing any screen in `apps/web` or `apps/mobile`.

## Interface copy (enforced by `scripts/ui-design-gate.mjs` in CI)

- Service rows, feature entries and example lists show the **name only**: icon, name, arrow. Do not add a grey caption under or beside each item — no access labels (「Google 帳號」「學校帳號」「可直接瀏覽」), storage notes (「儲存在此裝置」), descriptions, role eyebrows or recommendation reasons. Put conditions a screen reader needs in `accessibilityLabel` / `accessibilityHint`; let the destination page handle sign-in.
- No page intros, section blurbs, item counts (「共 10 項服務」) or footnotes. Show counts only while a search is active.
- No standing disclaimers: 「不代表…」「以…為準」「不會寫入／同步…」「送出前可以修改」「檢查後再送出」.
- No "AI" in headings or buttons (「AI 建議」「AI 理解的需求」「用 AI 理解」). Do not display the model's restatement of the user's request.
- No emoji as icons; no cheerleading lines (「繼續加油！」).
- Secondary text is for errors, loading, deadlines, places and amounts only.

When a test asserts removed copy, update the test to assert the copy is absent rather than restoring the copy.
