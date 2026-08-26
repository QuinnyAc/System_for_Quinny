import { clearAccessToken, getAccessToken } from "@/lib/auth";

const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const API_ROOT = `${API_ORIGIN.replace(/\/$/, "")}/api/v1`;
const REQUIRE_AUTH = process.env.NEXT_PUBLIC_REQUIRE_AUTH === "true";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function requestHeaders(init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }

  const token = getAccessToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  const url = `${API_ROOT}${path}`;
  const hadAccessToken = Boolean(getAccessToken());
  const request = () =>
    fetch(url, {
      ...init,
      cache: "no-store",
      headers: requestHeaders(init),
    });

  const response = await request();
  if (response.status !== 401) {
    return response;
  }

  if (hadAccessToken) {
    clearAccessToken();
  }

  if (REQUIRE_AUTH) {
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      window.location.assign("/login");
    }
    return response;
  }

  // Codespaces and local development can use the anonymous development user.
  // Retry once without a stale token after a restart or JWT secret change.
  return hadAccessToken ? request() : response;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchApi(path, init);

  if (response.status === 204) {
    return undefined as T;
  }

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    const detail = body?.detail;
    const message =
      typeof detail === "string" ? detail : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }

  return body as T;
}

export async function downloadApiFile(path: string, filename: string): Promise<void> {
  const response = await fetchApi(path);

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body?.detail;
    throw new ApiError(
      response.status,
      typeof detail === "string" ? detail : `Download failed with status ${response.status}`,
    );
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export function patchJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function putJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "PUT", body: JSON.stringify(body) });
}
