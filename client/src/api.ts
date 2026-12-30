export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/auth/login') {
    window.dispatchEvent(new Event('clinic-session-expired'));
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (data as { error?: string }).error || 'Request failed',
      data
    );
  }
  return data as T;
}

// multipart/form-data uploads (test-result attachments) — no JSON content type
export async function apiUpload<T = unknown>(
  path: string,
  formData: FormData
): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) window.dispatchEvent(new Event('clinic-session-expired'));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (data as { error?: string }).error || 'Upload failed',
      data
    );
  }
  return data as T;
}
