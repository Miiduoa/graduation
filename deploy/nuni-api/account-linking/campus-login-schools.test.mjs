import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  CAMPUS_LOGIN_SCHOOLS, campusSchoolIssuer, enabledCampusLoginSchools, isCampusSourceIssuer,
} from "./campus-login-schools.mjs";
import { CAMPUS_SOURCE_ISSUER } from "./campus-login-assertion.mjs";
import { trustedPlatformEntryCredential } from "./platform-entry-credential.mjs";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("the API school list is exactly the shared TronClass login school list", async () => {
  const shared = await read("../../../packages/shared/src/tronClassLoginSchools.ts");
  const listed = [...shared.matchAll(/\{ schoolId: '([a-z]+)', name: '[^']+', lmsOrigin: '([^']+)'/gu)]
    .map(match => [match[1], match[2]]);
  assert.ok(listed.length >= 8);
  assert.deepEqual(Object.entries(CAMPUS_LOGIN_SCHOOLS), listed);
  assert.equal(Object.isFrozen(CAMPUS_LOGIN_SCHOOLS), true);
  assert.equal(CAMPUS_SOURCE_ISSUER, "https://tronclass.pu.edu.tw");
});

test("migration 290 allows exactly the listed issuers and keeps the 288 subject rule", async () => {
  const sql = await read("./290_platform_tronclass_login_schools.sql");
  const allowed = [...sql.matchAll(/'(https:\/\/[^']+)'/gu)].map(match => match[1]);
  assert.deepEqual(allowed, Object.values(CAMPUS_LOGIN_SCHOOLS));
  assert.match(sql, /provider_subject ~ '\^\[1-9\]\[0-9\]\{0,15\}\$'/u);
  assert.match(sql, /provider_subject::numeric <= 9007199254740991/u);
  for (const forbidden of [/\bBEGIN\b|\bCOMMIT\b/u, /\bGRANT\b|CREATE ROLE/u, /\bDELETE\b|\bUPDATE\b/u, /DROP INDEX|one_tronclass_owner_idx/u])
    assert.doesNotMatch(sql, forbidden);
  const rollback = await read("./290_platform_tronclass_login_schools.rollback.sql");
  assert.deepEqual([...rollback.matchAll(/'(https:\/\/[^']+)'/gu)].map(match => match[1]), [CAMPUS_SOURCE_ISSUER]);
  assert.doesNotMatch(rollback, /\bDELETE\b|\bUPDATE\b/u);
});

test("issuer lookups accept only own listed school IDs and exact origins", () => {
  assert.equal(campusSchoolIssuer("thu"), "https://ilearn.thu.edu.tw");
  for (const value of ["THU", " thu", "tw-pu", "__proto__", "constructor", "toString", "", null, undefined, 1, ["pu"]])
    assert.equal(campusSchoolIssuer(value), null);
  assert.equal(isCampusSourceIssuer("https://ncut.tronclass.com"), true);
  for (const value of ["https://ncut.tronclass.com/", "https://az.tronclass.com", "https://other.example", null])
    assert.equal(isCampusSourceIssuer(value), false);
});

test("PU is always open; the setting adds listed schools and ignores everything else", () => {
  assert.deepEqual(enabledCampusLoginSchools(undefined), ["pu"]);
  assert.deepEqual(enabledCampusLoginSchools(""), ["pu"]);
  assert.deepEqual(enabledCampusLoginSchools(" THU, ncut ,other,__proto__,,"), ["pu", "thu", "ncut"]);
  assert.equal(Object.isFrozen(enabledCampusLoginSchools("thu")), true);
});

test("a TronClass credential from any listed school is a trusted entry credential", () => {
  const row = { state: "active", verified_at: "2026-12-14", method: "tronclass", provider_subject: "12345" };
  for (const issuer of Object.values(CAMPUS_LOGIN_SCHOOLS))
    assert.equal(trustedPlatformEntryCredential({ ...row, provider_issuer: issuer }), true);
  for (const issuer of ["https://other.example", "https://accounts.google.com", "https://tronclass.pu.edu.tw/"])
    assert.equal(trustedPlatformEntryCredential({ ...row, provider_issuer: issuer }), false);
  assert.equal(trustedPlatformEntryCredential({ ...row, provider_issuer: "https://ilearn.thu.edu.tw", provider_subject: "s1234" }), false);
});
