import { createHash, randomBytes } from "node:crypto";

export const random = () => randomBytes(32).toString("base64url");
export const challengeOf = (verifier) => createHash("sha256").update(verifier).digest("base64url");

// An error with a short code that the page turns into words (public/index.html).
export class Trouble extends Error {
  constructor(code, detail = "") { super(detail || code); this.code = code; }
}
