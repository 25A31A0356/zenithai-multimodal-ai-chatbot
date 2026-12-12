const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export const apiUrl = (path: string) => `${BASE}${path}`;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string = 'ERROR',
    public details?: { field: string; message: string }[],
  ) {
    super(message);
  }
}

let csrfToken: string | null = null;
let csrfPromise: Promise<string> | null = null;

export async function getCsrfToken(force = false): Promise<string> {
  if (csrfToken && !force) return csrfToken;
  if (!csrfPromise || force) {
    csrfPromise = fetch(apiUrl('/api/auth/csrf'), { credentials: 'include' })
      .then((r) => r.json())
      .then((d: { csrfToken: string }) => (csrfToken = d.csrfToken))
      .finally(() => (csrfPromise = null));
  }
  return csrfPromise;
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: { error?: { message?: string; code?: string; details?: ApiError['details'] } } = {};
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  const fallback =
    res.status === 0 || res.status >= 502
      ? 'The server is not reachable. Is the backend running?'
      : `Request failed (${res.status}).`;
  return new ApiError(res.status, body.error?.message ?? fallback, body.error?.code, body.error?.details);
}

/** fetch() with cookies + CSRF header; retries once if the CSRF token expired. */
export async function rawRequest(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!['GET', 'HEAD'].includes(method)) headers.set('X-CSRF-Token', await getCsrfToken());
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { ...init, method, headers, credentials: 'include' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'Network error: the server is not reachable. Check your connection.', 'NETWORK');
  }
  if (res.status === 403 && retry) {
    const clone = res.clone();
    const err = await toApiError(clone);
    if (err.code === 'CSRF') {
      await getCsrfToken(true);
      return rawRequest(path, init, false);
    }
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await rawRequest(path, { ...rest, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** Reads a text/event-stream response and calls onEvent for every SSE event. */
export async function readSSE(res: Response, onEvent: (event: string, data: unknown) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue; // heartbeat comment
      try {
        onEvent(event, JSON.parse(data.join('\n')));
      } catch {
        /* ignore malformed chunk */
      }
    }
  }
}
