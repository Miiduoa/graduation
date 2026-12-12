# School coursework browser checks

These scripts bundle production components and CSS with esbuild, then run them
in Chromium with local synthetic API responses. They do not use a school account.
All external requests are blocked; unexpected mutations fail the checks.

Use the repository's pinned Node version, installed workspace dependencies,
Python Playwright and Chromium. A system Chromium can be selected explicitly:

```sh
TRONCLASS_BROWSER_NODE=/path/to/node \
TRONCLASS_BROWSER_CHROMIUM=/path/to/chromium \
python scripts/tronclass-native-browser/run.py

TRONCLASS_BROWSER_NODE=/path/to/node \
TRONCLASS_BROWSER_CHROMIUM=/path/to/chromium \
python scripts/tronclass-native-browser/journey.py
```

`run.py` checks the production native school course at 1280px and 320px, in light
and dark themes, for ready, loading, error/retry and empty states. It exercises
course tabs and assignment preparation without submitting work. Authentication,
Next navigation and surrounding site chrome are fixtures.

`journey.py` checks 1280px light and 320px dark through the real HomePage,
useTodaySnapshot, NuniApp/UnifiedWorkspaceList, SchoolCourseWorkspace and
PersonalCalendar. The journey opens a homepage assignment with Enter, follows
the course's return link, visits the calendar and opens the same assignment.
It keeps production session/sign-in-options providers, HTTP clients, decoders,
coursework hooks and shared snapshot continuity. Only the Firebase sign-in state,
campus catalog, Next navigation and site chrome are replaced. The calendar entry
uses the fixture header, so this does not verify production global navigation.

Reports and screenshots are written to `tmp/tronclass-native-browser` or
`tmp/tronclass-coursework-browser`. `TRONCLASS_BROWSER_OUTPUT` can choose another
directory. Build metadata records the Git HEAD and hashes of bundled source
files; the journey also checks that those files remain unchanged through the run.

These checks validate local rendered behavior and cross-page data continuity.
They do not verify a real school login, backend requests, homework submission,
deployment configuration or Next router transitions.
