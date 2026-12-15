# nuni interface refinement — 2026-12-15

## Scope and base

This round starts at main `3ecb0438b02ad4d68743b54af204c9d53c5ea607` and refines the Web shell, Today, Profile and Settings. It follows `AGENTS.md` and `docs/design/CAMPUS_ONE_INTERFACE.md`: white surfaces, the existing deep-green accent, clear type, quiet separators and task-specific feedback.

No school-data source, authentication boundary, permission, submission endpoint, dependency, workflow or deployment configuration is changed. Native app screens and other feature-specific screens are outside this round.

## User-visible changes

- On phones up to 480px, the header separates account actions from school context and service search. Search has a visible label. Existing measured header and mobile-navigation insets still position popovers and keep content reachable.
- The desktop navigation has more room for destination labels. Toolbar controls, selected destinations, page margins and page-title typography use consistent shared tokens. Shared cards use a 12px radius and next-action titles retain their full text.
- Today gives the next class or deadline hierarchy through time, type and a narrow accent rule. It removes the full accent fill, preserves the primary action, and lets narrow to-do lists place their deadline and status beneath the complete task name. Four-column rows require a 40rem content area.
- Today loading and loaded states share the same board slots. Public service entries use a simple icon/name/arrow row without the old introduction and outer card frame.
- Profile uses identity and destination columns on wide screens, then a single column on phones. Saved items, friends, student card and records use the same entry rows. Existing profile records expose the account-settings edit action.
- Settings separates destinations from sign-out, removes the duplicated navigation on its overview, and gives appearance choices and save feedback a clear structure. Only fixed-size switches use a two-column grid; other controls can wrap at narrow widths or enlarged text. The switch knob styles no longer affect hidden screen-reader text.

## Local validation

Runtime: Node 22.23.5, dependencies from the existing locked workspace. No package or lockfile changes.

- Today: 6 existing suites, 231 tests passed.
- Profile and Settings: 2 existing suites, 93 tests passed.
- Header, service menu, shared controls and mobile-navigation inset: 7 existing suites, 238 tests passed.
- Total: 15 suites, 562 tests passed.
- Changed TSX ESLint: 0 errors. Settings retains one pre-existing `react-hooks/set-state-in-effect` warning in the local-preferences persistence effect.
- UI foundation, changed CSS, interface copy, helper-copy gates and `git diff --check` passed.
- The existing real-component interface fixture bundled successfully with explicit synthetic identity/data boundaries. This does not validate production accounts or Next routing.
- Full Web TypeScript exhausted the local heap; raising the heap ended at the process memory limit. The local Next production build also ended with exit 137. Neither is reported as passed. The current-head remote `Lint & Type Check`, `Build Web`, and required CI remain the authoritative completion gates.

Independent code review identified the narrow Settings row intrinsic-sizing regression, which was corrected before submission. Browser geometry, 200% text, dark mode and keyboard scenarios still require the repository's existing browser workflow evidence for this head. The production site could not be inspected from this session's browser, and its deployment is not claimed here.

## Design references

- [Apple HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout)
- [Apple HIG: Typography](https://developer.apple.com/design/human-interface-guidelines/typography)
- [Apple HIG: Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility.md)

These inform the hierarchy, readable typography and adaptable controls. Project tokens and the existing campus workflows remain the implementation source of truth.
