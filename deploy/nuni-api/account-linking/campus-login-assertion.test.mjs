import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, randomBytes } from "node:crypto";
import { createCampusAssertionVerifier, campusSourceSubject } from "./campus-login-assertion.mjs";
// The school list tests run with these in CI (same node --test step).
import "./campus-login-schools.test.mjs";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const time = 1807000000;
const transactionId = "cl_" + randomBytes(32).toString("base64url"), nonce = randomBytes(32).toString("base64url");
const header = { alg: "EdDSA", typ: "JWT", kid: "campus-test-1" };
const claims = { iss: "https://nuni.tw", aud: "nuni-platform-campus-login", sub: "12345", schoolId: "pu",
  sourceIssuer: "https://tronclass.pu.edu.tw", source: "authenticated-profile", jti: transactionId, nonce, iat: time, exp: time + 60 };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
function assertion(body = claims, head = header, key = privateKey) {
  const payload = encode(head) + "." + encode(body);
  return payload + "." + sign(null, Buffer.from(payload), key).toString("base64url");
}
const verifier = createCampusAssertionVerifier({ publicKey, keyId: header.kid, now: () => time * 1000 });
const verify = (token, overrides = {}) => verifier.verify({ assertion: token, transactionId, nonce, ...overrides });
const invalid = token => assert.rejects(() => verify(token), { code: "CAMPUS_LOGIN_PROOF_INVALID" });

test("pinned Ed25519 assertion establishes source ownership without a campus role", async () => {
  assert.deepEqual(await verify(assertion()), { issuer: claims.sourceIssuer, subject: "12345", schoolId: "pu", source: "authenticated-profile" });
  assert.equal(Object.isFrozen(await verify(assertion())), true);
});

test("signature, algorithm, key ID and exact protected header are required", async () => {
  await invalid(assertion(claims, header, generateKeyPairSync("ed25519").privateKey));
  for (const change of [{ alg: "none" }, { alg: "RS256" }, { kid: "other" }, { typ: "at+jwt" },
    { jku: "https://untrusted.example/keys" }, { crit: ["extension"] }]) await invalid(assertion(claims, { ...header, ...change }));
  const token = assertion();
  await invalid(token.slice(0, -12) + "A".repeat(12));
  await invalid(token + "=");
  await invalid("a.b.c");
  await invalid("x".repeat(8193));
});

test("issuer, audience, source and signed transaction bindings cannot be substituted", async () => {
  for (const change of [{ iss: "https://other.example" }, { aud: "another-service" }, { aud: [claims.aud] },
    { sourceIssuer: "https://other.example" }, { schoolId: "other" }, { source: "submitted-account" },
    { jti: "cl_" + "x".repeat(43) }, { nonce: "x".repeat(43) }, { role: "student" }, { membership: "verified" }])
    await invalid(assertion({ ...claims, ...change }));
  const missing = { ...claims }; delete missing.source;
  await invalid(assertion(missing));
  await assert.rejects(() => verify(assertion(), { transactionId: "cl_" + "z".repeat(43) }), { code: "CAMPUS_LOGIN_PROOF_INVALID" });
  await assert.rejects(() => verify(assertion(), { nonce: "z".repeat(43) }), { code: "CAMPUS_LOGIN_PROOF_INVALID" });
});

test("only canonical positive source IDs are accepted", async () => {
  for (const sub of ["0", "-1", "001", "1.0", "1e3", " 123", "123 ", "student@example.test", 123,
    "9007199254740992", "123\u0000"]) {
    assert.equal(campusSourceSubject(sub), false);
    await invalid(assertion({ ...claims, sub }));
  }
  assert.equal(campusSourceSubject("9007199254740991"), true);
});

test("freshness rejects expired, future, overlong and malformed assertions", async () => {
  for (const change of [{ iat: time - 60, exp: time }, { iat: time + 6 }, { iat: time - 61, exp: time + 1 },
    { exp: time + 61 }, { iat: time, exp: time }, { iat: String(time) }, { exp: time + 0.5 }, { iat: 0 }])
    await invalid(assertion({ ...claims, ...change }));
  assert.equal((await verify(assertion({ ...claims, iat: time + 5, exp: time + 60 }))).subject, "12345");
});

test("trust configuration must explicitly pin an Ed25519 key and bounded key ID", () => {
  assert.throws(() => createCampusAssertionVerifier({ publicKey, keyId: "" }), /configuration/u);
  assert.throws(() => createCampusAssertionVerifier({ publicKey, keyId: "bad key id" }), /configuration/u);
  assert.throws(() => createCampusAssertionVerifier({ publicKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey, keyId: "ec" }), /Ed25519/u);
});

test("other listed schools are proof only when this host opens them, under their own issuer", async () => {
  const thu = { ...claims, schoolId: "thu", sourceIssuer: "https://ilearn.thu.edu.tw" };
  await invalid(assertion(thu));
  const open = createCampusAssertionVerifier({ publicKey, keyId: header.kid, now: () => time * 1000, schoolIds: ["pu", "thu"] });
  const check = token => open.verify({ assertion: token, transactionId, nonce });
  assert.deepEqual(await check(assertion(thu)),
    { issuer: "https://ilearn.thu.edu.tw", subject: "12345", schoolId: "thu", source: "authenticated-profile" });
  assert.equal((await check(assertion())).schoolId, "pu");
  for (const change of [{ sourceIssuer: claims.sourceIssuer }, { schoolId: "nsysu" }, { schoolId: "THU" },
    { schoolId: "__proto__" }, { schoolId: "constructor" }, { schoolId: ["thu"] }, { sourceIssuer: "https://ilearn.thu.edu.tw/" }])
    await assert.rejects(() => check(assertion({ ...thu, ...change })), { code: "CAMPUS_LOGIN_PROOF_INVALID" });
});

test("school configuration keeps PU open and accepts only listed schools", () => {
  for (const schoolIds of [[], ["thu"], ["pu", "other"], ["pu", "__proto__"], "pu", null])
    assert.throws(() => createCampusAssertionVerifier({ publicKey, keyId: "k", schoolIds }), /school configuration/u);
  assert.doesNotThrow(() => createCampusAssertionVerifier({ publicKey, keyId: "k", schoolIds: ["pu", "thu", "ncut"] }));
});
