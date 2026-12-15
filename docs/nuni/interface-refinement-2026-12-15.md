# nuni interface refinement — 2026-12-15

## Scope and base

This round starts at main `3ecb0438b02ad4d68743b54af204c9d53c5ea607` and refines the Web shell, Today, Profile and Settings, plus a desktop management-navigation defect found during browser verification. It follows `AGENTS.md` and `docs/design/CAMPUS_ONE_INTERFACE.md`: white surfaces, the existing deep-green accent, clear type, quiet separators and task-specific feedback.

This round authors no changes to school-data sources, authentication boundaries, permissions, submission endpoints, dependencies, workflows or deployment configuration. Subsequent merges retain concurrent main changes without attributing them to this interface work. Native app screens and other feature-specific screens are outside this round.

## User-visible changes

- On portrait phones up to 480px wide, the header separates account actions from school context and service search. Search has a visible label; enlarged text can give school context and search their own rows. Short windows keep the compact toolbar so enlarged text leaves enough space for menus. Mobile destination labels can wrap as complete entries instead of splitting English words. Existing measured header and mobile-navigation insets still position popovers and keep content reachable.
- The desktop navigation has more room for destination labels. Toolbar controls, selected destinations, page margins and page-title typography use consistent shared tokens. Shared cards use a 12px radius and next-action titles retain their full text.
- Today gives the next class or deadline hierarchy through time, type and a narrow accent rule. It removes the full accent fill, preserves the primary action, and lets narrow to-do lists place their deadline and status beneath the complete task name. Four-column rows require a 40rem content area.
- Today loading and loaded states share the same board slots. Public service entries use a simple icon/name/arrow row without the old introduction and outer card frame.
- When enlarged text leaves insufficient reading width, Today's heading, date and planning action stack into separate rows instead of squeezing the title and date beside the button.
- Profile uses identity and destination columns on wide screens, then a single column on phones. Saved items, friends, student card and records use the same entry rows. Existing profile records expose the account-settings edit action.
- Settings separates destinations from sign-out and gives appearance choices and save feedback a clear structure. Its phone overview replaces the category sidebar; the integrated desktop layout keeps main's restored sidebar. The overview retains a visible return to Profile and preserves the selected campus. Only fixed-size switches use a two-column grid; other controls can wrap at narrow widths or enlarged text. The switch knob styles no longer affect hidden screen-reader text.
- Management keeps its sidebar when the dedicated AdminHeader is used. The sidebar is replaced only when an actual platform navigation rail is mounted; desktop users no longer lose all management destinations.
- The two management overview tables retain readable column widths on phones and expose one named, keyboard-accessible horizontal scrolling region. Long case and school names wrap normally instead of collapsing into one-character columns; native table semantics and desktop layouts remain intact.

## Local validation

Runtime: Node 22.23.5, dependencies from the existing locked workspace. No package or lockfile changes.

- Today: 6 existing suites, 231 tests passed.
- Profile and Settings: 2 existing suites, 93 tests passed.
- Header, service menu, shared controls and mobile-navigation inset: 7 existing suites, 238 tests passed.
- Calendar school-deadline status: 1 existing suite, 21 tests passed.
- Management workspace, header and navigation: 3 existing suites, 104 tests passed.
- Total: 19 suites, 687 tests passed.
- Changed TSX ESLint: 0 errors. Settings retains one pre-existing `react-hooks/set-state-in-effect` warning in the local-preferences persistence effect.
- UI foundation, changed CSS, interface copy, helper-copy gates and `git diff --check` passed.
- The existing real-component interface fixture bundled successfully with explicit synthetic identity/data boundaries. This does not validate production accounts or Next routing.
- Full Web TypeScript exhausted the local heap; raising the heap ended at the process memory limit. The local Next production build also ended with exit 137. Neither is reported as passed. The current-head remote `Lint & Type Check`, `Build Web`, and required CI remain the authoritative completion gates.

Independent code review identified the narrow Settings row intrinsic-sizing regression, which was corrected before submission. The existing Timetable Browser now exercises real Settings and Profile at 320px, dark mode and 200% text, including long English/Chinese actions, keyboard traversal and the return journey. It also measures the visible service label after the welcome introduction was removed.

## Remote verification and follow-up

[PR #1314](https://github.com/Miiduoa/graduation/pull/1314) first head `d193cb5556d502d52c3d6b0dfd8c43a3cf413461` completed the full Web build in [Timetable Browser](https://github.com/Miiduoa/graduation/actions/runs/49461049304). Its rendered desktop, mobile, 320px and dark screenshots were inspected. The first Interface Design Browser exposed clipped menu controls in short windows at 200% text; the compact-toolbar height condition addresses that regression without reducing text, touch targets or the viewport assertions.

Remote checks also exposed two defects already present on the base: the management sidebar was hidden with no replacement rail, and Calendar's browser check expected a removed generic warning despite the component and unit test preserving the source-specific error. Management navigation is repaired and its browser checks now verify the actual 15 named section destinations. Calendar retains its incomplete-data and recovery checks while asserting the specific fixture error. No workflow or protection rule is changed.

PR #1314 was merged by a separate operation while verification was still running, as `424a7dd378bb80471dd68fbd38ff7347854f204e`. Its original CI was cancelled before Lint & Type Check completed. The follow-up starts at current main `d24fd325610293406e3155f5a38068310a3b1fa1`, preserving the intervening school-data and merchant changes. All follow-up browser changes require a new exact-head Actions run. The production site could not be inspected from this session's browser, and its deployment is not claimed here.

Follow-up head `5ca5aae37dbbb6c54c5ae420c43adbd036ddef31` integrates main `3e3cd30247dea0f4f4a9b68712be7f1a2f9dd36e`. Its full remote Lint & Type Check, Security Gates, Functions Tests, CodeQL, Interface, Calendar and Today Agent checks succeeded. Management reached 92 checks and 20 screenshots, exposing one remaining obsolete approval-message assertion and the narrow-table reading defect on visual review. The Admin fixture now explicitly inlines the same disabled ordering flag as the product default; browser assertions preserve the current approval receipt and exact merchant routes. The management-table changes have 36 passing component checks (including existing shared-kit checks), and still require their updated browser run. The final Settings/Profile 320px journey remains separately tracked until reached by the complete Timetable smoke flow.

Head `9472057140f2086cb864a9b96d2f9e7de29812bd` passed [Admin Workspace Browser](https://github.com/Miiduoa/graduation/actions/runs/49468231008): 113 checks, 31 screenshots and no page errors. Visual review of 320px dark, 390px light and 1440px light confirms readable table titles. Both overview tables pass native left/right keyboard scrolling, far-column reachability and return checks, with one named scrolling region and no document overflow. Calendar and Today Agent also passed at this head. These results precede the next main integration and are not a claim that every required check or the Settings/Profile journey has finished.

The same head passed Interface Design Browser, CodeQL and the full Web build in [Timetable Browser](https://github.com/Miiduoa/graduation/actions/runs/49468231017). Timetable reached the new Settings scenario after 63 earlier checks, then stopped because the global English interface had translated the language field's accessible name. The browser check now uses the actual translated names and records failure state before restoring preferences. Its screenshot also exposed split English navigation words at 320px and 200% text; the responsive navigation is corrected without shrinking text, and the same scenario now checks complete words, visible text bounds and 44px controls. The four final Settings/Profile screenshots still require a successful new-head run.

The follow-up also integrates main `947d28f6594ac01f742ab7fb851121384a6213e8`, retaining #1321's food-counter changes, #1322's merchant/assistant routing and #1324's management navigation and announcement-sync fixes. The overlapping Admin browser checks retain both the new oversight destinations and this round's native table-scrolling assertions. The integrated head requires fresh remote verification before merge or release.

Main then advanced to `264fc7ab0dfd836cdbcf14ee30f0f27261985cc3` (#1325). This integration preserves its merchant/session fixes, desktop Settings sidebar and school-picker close-control improvements. Overlapping merchant browser checks are deduplicated, and the new English reflow scenario uses the updated service-menu accessible name. Guest header actions retain their intrinsic width; school and search controls wrap independently as text grows. A fresh exact-head run remains required for the combined version.

Head `cf959011d460c97dd91de239a83cdba81d55fe11` passed Admin Workspace Browser (161 checks and 31 screenshots), Interface Design Browser and CodeQL. Timetable completed the full Web build, all six enlarged English navigation-label checks and the General, Appearance and Privacy Settings journeys. The final return to Profile exposed browser theme-color metadata being reset by client navigation while the persistent appearance component remained mounted. Two focused regressions reproduced the stale light metadata before the fix. A head-only metadata observer now keeps browser chrome aligned with the displayed theme without resetting an appearance preview; attribute updates are idempotent and the observer disconnects on unmount. The two related suites pass all 38 tests. The strict browser color assertion is unchanged; a successful final Profile journey is still required. This head's full CI was cancelled externally before completion and is not reported as passing.

The next integration includes main `64a83804bf705e7eee6bd7fb82e8d960bc765330` (#1327–#1330). It preserves the updated legacy destinations, mobile cleanup, short-window popover clamps and the actual-platform-rail condition for desktop management tabs. Two merchant-route test expectations are aligned with the current shared `merchant` service entry after reproducing nine failures; the same suites then pass 64 tests, with campus scope, private-read denial and recovery assertions intact. The distinct `merchant-workspace` destination is unchanged. The combined interface fixture bundles 630 source hashes and 27 explicit import boundaries; updated CSS parses, the three browser scripts pass Python syntax checks, and the interface gate passes. The integrated revision still requires fresh full CI and browser evidence before release.

## Design references

- [Apple HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout)
- [Apple HIG: Typography](https://developer.apple.com/design/human-interface-guidelines/typography)
- [Apple HIG: Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility.md)

These inform the hierarchy, readable typography and adaptable controls. Project tokens and the existing campus workflows remain the implementation source of truth.
