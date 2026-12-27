import { hashSync } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { verifyAdminAuthorization } from "./adminAuth.js";

const line = "prince:" + hashSync("correct horse battery staple", 4);
const header = "Basic " + Buffer.from("prince:correct horse battery staple").toString("base64");

describe("admin session credential verifier", () => {
  it("accepts only the configured username and password", () => {
    expect(verifyAdminAuthorization(header, line)).toBe(true);
    expect(verifyAdminAuthorization("Basic " + Buffer.from("prince:wrong").toString("base64"), line)).toBe(false);
    expect(verifyAdminAuthorization("Basic " + Buffer.from("other:correct horse battery staple").toString("base64"), line)).toBe(false);
  });
  it("fails closed on missing or malformed input", () => {
    expect(verifyAdminAuthorization(undefined, line)).toBe(false);
    expect(verifyAdminAuthorization(header, "")).toBe(false);
    expect(verifyAdminAuthorization("Bearer something", line)).toBe(false);
    expect(verifyAdminAuthorization("Basic !!!", line)).toBe(false);
  });
  it("accepts Apache cost-12 $2y bcrypt hashes and passwords containing colons", () => {
    const hash = hashSync("a:b:c", 12).replace(/^\$2[ab]\$/, "$2y$");
    const value = "ops:" + hash;
    const auth = "Basic " + Buffer.from("ops:a:b:c").toString("base64");
    expect(verifyAdminAuthorization(auth, value)).toBe(true);
  });
});
