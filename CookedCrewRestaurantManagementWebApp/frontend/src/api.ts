export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const csrfToken = () => document.cookie.match(/(?:^|; )csrftoken=([^;]+)/)?.[1] ?? "";

function describe(body: unknown, field = ""): string {
  if (typeof body === "string") {
    const label = field && !["detail", "non_field_errors"].includes(field)
      ? `${field.replace(/_/g, " ")}: ` : "";
    return label ? label[0].toUpperCase() + label.slice(1) + body : body;
  }
  if (Array.isArray(body)) {
    return body.map((b) => describe(b, field)).filter(Boolean).join(" ");
  }
  if (body && typeof body === "object") {
    return Object.entries(body).map(([k, v]) => describe(v, /^\d+$/.test(k) ? field : k))
      .filter(Boolean).join(" ");
  }
  return "";
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      credentials: "same-origin",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(method === "GET" ? {} : { "X-CSRFToken": csrfToken() }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Cannot reach the server. Check that the backend is running.", 0);
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = response.status >= 500 || data === null
      ? "The server had a problem. Please try again."
      : describe(data);
    if (response.status === 403 && /credentials were not provided/i.test(message)) {
      window.dispatchEvent(new Event("session-expired"));
    }
    throw new ApiError(message, response.status);
  }
  return data as T;
}
