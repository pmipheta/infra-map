import { timingSafeEqual } from "node:crypto";
import { compareSync } from "bcryptjs";

function sameText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Verify HTTP Basic credentials against the private htpasswd-style env value.
 * Used only by the public session capability endpoint; Traefik still enforces
 * Basic Auth on every real admin route.
 */
export function verifyAdminAuthorization(header: string | undefined, htpasswdLine: string): boolean {
  if (!header || !htpasswdLine) return false;
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header.trim());
  if (!match) return false;
  let decoded: string;
  try { decoded = Buffer.from(match[1], "base64").toString("utf8"); }
  catch { return false; }
  const colon = decoded.indexOf(":");
  if (colon <= 0) return false;
  const username = decoded.slice(0, colon);
  const password = decoded.slice(colon + 1);
  const separator = htpasswdLine.indexOf(":");
  if (separator <= 0) return false;
  const expectedUser = htpasswdLine.slice(0, separator);
  let hash = htpasswdLine.slice(separator + 1).trim();
  if (hash.startsWith("$2y$")) hash = "$2b$" + hash.slice(4);
  if (!sameText(username, expectedUser)) return false;
  try { return compareSync(password, hash); } catch { return false; }
}
