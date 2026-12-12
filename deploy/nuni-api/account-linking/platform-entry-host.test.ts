import { generateKeyPairSync } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { createApp, isPublicApiRoute } from "../app";
import { createDatabase } from "../database";

const campusPath = "/v1/auth/platform/campus-login/";
const googlePath = "/v1/auth/platform/account-links/google/";

afterEach(() => { vi.unstubAllEnvs(); });

it("only admits the exact enabled platform entry routes through campus authentication", () => {
  vi.stubEnv("NUNI_CAMPUS_LOGIN_ENABLED", "false");
  vi.stubEnv("NUNI_GOOGLE_ACCOUNT_LINK_ENABLED", "true");
  expect(isPublicApiRoute("POST", campusPath + "start")).toBe(false);
  expect(isPublicApiRoute("GET", googlePath + "status")).toBe(true);
  expect(isPublicApiRoute("POST", googlePath + "status")).toBe(false);
  vi.stubEnv("NUNI_CAMPUS_LOGIN_ENABLED", "true");
  vi.stubEnv("NUNI_GOOGLE_ACCOUNT_LINK_ENABLED", "false");
  expect(isPublicApiRoute("GET", googlePath + "status")).toBe(false);
  expect(isPublicApiRoute("POST", campusPath + "start")).toBe(true);
  expect(isPublicApiRoute("GET", campusPath + "start")).toBe(false);
  expect(isPublicApiRoute("POST", campusPath + "start/admin")).toBe(false);
});

it("signs in with TronClass and links Google to the same platform account", async () => {
  const campus = generateKeyPairSync("ed25519");
  const keyId = "test-campus";
  const clientId = "test.apps.googleusercontent.com";
  const google = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...await exportJWK(google.publicKey), kid: "test-google", alg: "RS256", use: "sig" };
  vi.stubEnv("NUNI_CAMPUS_LOGIN_ENABLED", "true");
  vi.stubEnv("NUNI_GOOGLE_ACCOUNT_LINK_ENABLED", "true");
  vi.stubEnv("NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID", keyId);
  vi.stubEnv("NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY", campus.publicKey.export({ type: "spki", format: "pem" }).toString());
  const attendanceCodeSecret = "test-platform-entry-session-secret-over-thirty-two";
  const db = await createDatabase({ attendanceCodeSecret, seedDemo: false });
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  try {
    await db.query(`INSERT INTO platform_identity_providers
      (kind,issuer,client_id,jwks_uri,authorization_endpoint,token_endpoint,state)
      VALUES('google-consumer','https://accounts.google.com',$1,'https://www.googleapis.com/oauth2/v3/certs',
        'https://accounts.google.com/o/oauth2/v2/auth','https://oauth2.googleapis.com/token','enabled')`, [clientId]);
    app = await createApp(db, {
      auth: { mode: "campus-account" }, enableDemoAuth: false,
      campusAccountSessionSecret: "test-campus-account-session-secret-over-thirty-two", attendanceCodeSecret,
      externalIdpJwksFetch: async () => Response.json({ keys: [jwk] }),
    });
    const start = await app.inject({ method: "POST", url: campusPath + "start", payload: {} });
    expect(start.statusCode).toBe(200);
    const { transactionId, nonce } = start.json<{ transactionId: string, nonce: string }>();
    const assertion = await new SignJWT({ schoolId: "pu", sourceIssuer: "https://tronclass.pu.edu.tw", source: "authenticated-profile", nonce })
      .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: keyId }).setJti(transactionId)
      .setIssuer("https://nuni.tw").setAudience("nuni-platform-campus-login").setSubject("12345")
      .setIssuedAt().setExpirationTime("60s").sign(campus.privateKey);
    const complete = await app.inject({ method: "POST", url: campusPath + "complete", payload: { transactionId, nonce, assertion } });
    expect(complete.statusCode).toBe(200);
    const { sessionHandle, platformAccountId } = complete.json<{ sessionHandle: string, platformAccountId: string }>();
    const headers = { authorization: "Platform " + sessionHandle };
    const delivery = await app.inject({ method: "POST", url: campusPath + "deliver", headers, payload: {} });
    expect(delivery.statusCode).toBe(200);
    const current = await app.inject({ method: "GET", url: "/v1/auth/platform/sessions/current", headers });
    expect(current.json()).toMatchObject({ authenticated: true, platformAccountId });
    const available = await app.inject({ method: "GET", url: googlePath + "status", headers });
    expect(available.json()).toMatchObject({ platformAccountId, methods: ["tronclass"], googleLink: "available" });
    const linking = await app.inject({ method: "POST", url: googlePath + "start", headers, payload: {} });
    expect(linking.statusCode).toBe(200);
    const link = linking.json<{ transactionId: string, nonce: string }>();
    const idToken = await new SignJWT({ nonce: link.nonce }).setProtectedHeader({ alg: "RS256", kid: "test-google" })
      .setIssuer("https://accounts.google.com").setAudience(clientId).setSubject("google-subject")
      .setIssuedAt().setExpirationTime("60s").sign(google.privateKey);
    const linked = await app.inject({ method: "POST", url: googlePath + "complete", headers,
      payload: { transactionId: link.transactionId, nonce: link.nonce, idToken } });
    expect(linked.statusCode).toBe(200);
    const inventory = await app.inject({ method: "GET", url: googlePath + "status", headers });
    expect(inventory.json()).toMatchObject({ platformAccountId, currentMethod: "tronclass", methods: ["google", "tronclass"], googleLink: "linked" });
    let last;
    for (let index = 0; index < 11; index++) {
      last = await app.inject({ method: "POST", url: campusPath + "start", payload: {} });
    }
    expect(last?.statusCode).toBe(429);
  } finally {
    await app?.close();
    await db.close();
  }
}, 180_000);
