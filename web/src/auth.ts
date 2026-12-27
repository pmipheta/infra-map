export const ADMIN_STORAGE_KEY = "infra-map-admin-auth";

export function storedAdminToken(): string {
  try { return window.sessionStorage.getItem(ADMIN_STORAGE_KEY) ?? ""; } catch { return ""; }
}

export function storeAdminToken(token: string): void {
  try {
    if (token) window.sessionStorage.setItem(ADMIN_STORAGE_KEY, token);
    else window.sessionStorage.removeItem(ADMIN_STORAGE_KEY);
  } catch { /* Session storage unavailable: keep token in memory only. */ }
}

export function basicToken(username: string, password: string): string {
  return window.btoa(username + ":" + password);
}

export async function checkAdminToken(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const response = await fetch("/api/admin/session", {
      headers: { Authorization: "Basic " + token },
      cache: "no-store",
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { authenticated?: boolean };
    return result.authenticated === true;
  } catch { return false; }
}

export function adminFetch(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", "Basic " + token);
  return fetch(path, { ...init, headers });
}
