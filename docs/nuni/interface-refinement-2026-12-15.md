# nuni interface refinement — 2026-12-15

## Scope and base

This round starts at main `3ecb0438b02ad4d68743b54af204c9d53c5ea607` and refines the Web shell, Today, Profile and Settings, plus a desktop management-navigation defect found during browser verification. It follows `AGENTS.md` and `docs/design/CAMPUS_ONE_INTERFACE.md`: white surfaces, the existing deep-green accent, clear type, quiet separators and task-specific feedback.

No school-data source, authentication boundary, permission, submission endpoint, dependency, workflow or deployment configuration is changed. Native app screens and other feature-specific screens are outside this round.

## User-visible changes

- On portrait phones up to 480px wide, the header separates account actions from school context and service search. Search has a visible label. Short windows keep the compact toolbar so enlarged text leaves enough space for menus. Existing measured header and mobile-navigation insets still position popovers and keep content reachable.
- The desktop navigation has more room for destination labels. Toolbar controls, selected destinations, page margins and page-title typography use consistent shared tokens. Shared cards use a 12px radius and next-action titles retain their full text.
- Today gives the next class or deadline hierarchy through time, type and a narrow accent rule. It removes the full accent fill, preserves the primary action, and lets narrow to-do lists place their deadline and status beneath the complete task name. Four-column rows require a 40rem content area.
- Today loading and loaded states share the same board slots. Public service entries use a simple icon/name/arrow row without the old introduction and outer card frame.
- When enlarged text leaves insufficient reading width, Today's heading, date and planning action stack into separate rows instead of squeezing the title and date beside the button.
- Profile uses identity and destination columns on wide screens, then a single column on phones. Saved items, friends, student card and records use the same entry rows. Existing profile records expose the account-settings edit action.
- Settings separates destinations from sign-out, removes the duplicated navigation on its overview, and gives appearance choices and save feedback a clear structure. The overview retains a visible return to Profile and preserves the selected campus. Only fixed-size switches use a two-column grid; other controls can wrap at narrow widths or enlarged text. The switch knob styles no longer affect hidden screen-reader text.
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

## Design references

- [Apple HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout)
- [Apple HIG: Typography](https://developer.apple.com/design/human-interface-guidelines/typography)
- [Apple HIG: Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility.md)

These inform the hierarchy, readable typography and adaptable controls. Project tokens and the existing campus workflows remain the implementation source of truth.
