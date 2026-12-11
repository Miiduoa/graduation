# 我的介面驗收

Build with `node scripts/qa/profile-design/build.mjs`, then serve
`artifacts/profile-design` with a local static server. Open
`/index.html?path=/profile` before selecting another local destination.

This uses the actual profile page, account disclosures, shell and CSS. Only
identity, school, data access and Next routing are replaced; unexpected network
calls fail. All people and records are synthetic. Destination receipts confirm
the local URL only, not the destination feature or its authorization.

Supported query options:

- `role=guest|student|platform`
- `profileState=ready|loading|empty|profile-error|identity-error|long-name`
- `theme=light|dark`, `text=200`, `motion=reduce`

Check desktop and 390/320px widths, both themes, larger text, visible keyboard
focus, disclosure opening, and context-preserving destination links. The build
stores input hashes in `source-sha256.json`; rebuild after source changes.

For the automated isolated checks, install Python Playwright and its Chromium
runtime, then run `python scripts/qa/profile-design/check.py` after building.
An existing Chromium executable may be selected with `CHROME_PATH`. The script
starts its own local server, blocks external requests and every non-GET request,
and records eleven scenarios in `artifacts/profile-design/validation.json` with
screenshots. New service destinations must have an actual app route as well as
preserve the expected query and fragment.

This fixture does not verify real accounts, production APIs, native devices or a
deployment. It never submits to a school or platform service.
