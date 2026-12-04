// A Web BFF assertion proves an authenticated source account, not enrollment.
import { createPublicKey, verify as verifySignature } from "node:crypto";

export const CAMPUS_ASSERTION_ISSUER = "https://nuni.tw";
export const CAMPUS_ASSERTION_AUDIENCE = "nuni-platform-campus-login";
export const CAMPUS_SOURCE_ISSUER = "https://tronclass.pu.edu.tw";
export const CAMPUS_LOGIN_TRANSACTION = /^cl_[A-Za-z0-9_-]{43}$/u;
export const CAMPUS_LOGIN_NONCE = /^[A-Za-z0-9_-]{43}$/u;

export function campusSourceSubject(value) {
  return typeof value === "string" && /^[1-9][0-9]{0,15}$/u.test(value) &&
    Number.isSafeInteger(Number(value)) && String(Number(value)) === value;
}

function plain(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function exact(value, keys) {
  return plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function createCampusAssertionVerifier({ publicKey, keyId, now = Date.now }) {
  if (typeof keyId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/u.test(keyId) || typeof now !== "function")
    throw new Error("Campus assertion trust configuration is missing");
  const key = publicKey?.type === "public" ? publicKey : createPublicKey(publicKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Campus assertion requires an Ed25519 public key");
  const invalid = () => { throw Object.assign(new Error("CAMPUS_LOGIN_PROOF_INVALID"), { code: "CAMPUS_LOGIN_PROOF_INVALID", statusCode: 401 }); };
  return {
    async verify({ assertion, transactionId, nonce }) {
      if (!CAMPUS_LOGIN_TRANSACTION.test(transactionId) || !CAMPUS_LOGIN_NONCE.test(nonce) ||
          typeof assertion !== "string" || assertion.length > 8192) invalid();
      const parts = assertion.split(".");
      if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/u.test(part))) invalid();
      let header, claims, signature;
      try {
        const decode = part => {
          const bytes = Buffer.from(part, "base64url");
          if (bytes.toString("base64url") !== part) invalid();
          return bytes;
        };
        header = JSON.parse(decode(parts[0]).toString("utf8"));
        claims = JSON.parse(decode(parts[1]).toString("utf8"));
        signature = decode(parts[2]);
      } catch { invalid(); }
      // No caller-supplied JWKS URL, algorithm switch, critical header or extra grants.
      if (!exact(header, ["alg", "typ", "kid"]) || header.alg !== "EdDSA" || header.typ !== "JWT" ||
          header.kid !== keyId || signature.length !== 64) invalid();
      if (!verifySignature(null, Buffer.from(parts[0] + "." + parts[1]), key, signature)) invalid();
      if (!exact(claims, ["iss", "aud", "sub", "schoolId", "sourceIssuer", "source", "jti", "nonce", "iat", "exp"]) ||
          claims.iss !== CAMPUS_ASSERTION_ISSUER || claims.aud !== CAMPUS_ASSERTION_AUDIENCE ||
          claims.schoolId !== "pu" || claims.sourceIssuer !== CAMPUS_SOURCE_ISSUER ||
          claims.source !== "authenticated-profile" || !campusSourceSubject(claims.sub) ||
          claims.jti !== transactionId || claims.nonce !== nonce) invalid();
      const time = Math.floor(now() / 1000);
      if (!Number.isSafeInteger(time) || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
          claims.iat <= 0 || claims.iat > time + 5 || claims.exp <= time ||
          claims.exp <= claims.iat || claims.exp - claims.iat > 60 || time - claims.iat > 60) invalid();
      return Object.freeze({ issuer: CAMPUS_SOURCE_ISSUER, subject: claims.sub, schoolId: "pu", source: "authenticated-profile" });
    }
  };
}
