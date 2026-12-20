export type User = { id: string; login: string; balance: string };

export class ApiError extends Error {
  constructor(
    public code: string,
    public field?: string,
    public uncertain = false,
    public quote?: unknown,
  ) {
    super(code);
  }
}

export async function request(path: string, options?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
      credentials: "same-origin",
      ...options,
      headers: { "Content-Type": "application/json", ...options?.headers },
    });
  } catch {
    throw new ApiError("NETWORK_ERROR", undefined, true);
  }
  if (response.status === 204) return undefined;
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ApiError("INVALID_RESPONSE", undefined, true);
  }
  if (!response.ok) {
    const error =
      typeof data === "object" && data !== null && "error" in data
        ? data.error
        : null;
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
    ) {
      throw new ApiError(
        error.code,
        "field" in error && typeof error.field === "string"
          ? error.field
          : undefined,
        response.status >= 500,
        data && typeof data === "object" && "quote" in data ? data.quote : undefined,
      );
    }
    throw new ApiError("REQUEST_FAILED", undefined, response.status >= 500);
  }
  return data;
}

function sessionUser(data: unknown): User | null {
  if (typeof data !== "object" || data === null || !("user" in data))
    throw new ApiError("INVALID_RESPONSE", undefined, true);
  const user = data.user;
  if (user === null) return null;
  if (
    typeof user !== "object" ||
    user === null ||
    !("id" in user) ||
    typeof user.id !== "string" ||
    !("login" in user) ||
    typeof user.login !== "string" ||
    !("balance" in user) ||
    typeof user.balance !== "string"
  )
    throw new ApiError("INVALID_RESPONSE", undefined, true);
  return { id: user.id, login: user.login, balance: user.balance };
}

export async function getSession(): Promise<User | null> {
  return sessionUser(await request("/auth/session"));
}
async function authenticate(
  path: string,
  loginValue: string,
  password: string,
): Promise<User> {
  const user = sessionUser(
    await request(path, {
      method: "POST",
      body: JSON.stringify({ login: loginValue, password }),
    }),
  );
  if (!user) throw new ApiError("INVALID_RESPONSE", undefined, true);
  return user;
}
export async function login(
  loginValue: string,
  password: string,
): Promise<User> {
  return authenticate("/auth/login", loginValue, password);
}
export async function register(
  loginValue: string,
  password: string,
): Promise<User> {
  return authenticate("/auth/register", loginValue, password);
}
export async function logout(): Promise<void> {
  await request("/auth/logout", { method: "POST" });
}

export type NewEvent = { question: string; resolutionCriteria: string; closesAt: string };
export async function createEvent(event: NewEvent, key: string, userId: string): Promise<string> {
  const result = await request('/events', {
    method: 'POST',
    headers: { 'Idempotency-Key': key, 'X-Expected-User-Id': userId },
    body: JSON.stringify(event),
  });
  if (typeof result !== 'object' || result === null || !('id' in result) ||
      typeof result.id !== 'string' || !('creatorId' in result) || result.creatorId !== userId)
    throw new ApiError('INVALID_RESPONSE', undefined, true);
  return result.id;
}


export type Position = { eventId: string; question: string; outcome: 'YES' | 'NO'; shares: string };

function isPosition(value: unknown): value is Position {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<Position>;
  return typeof item.eventId === 'string' && typeof item.question === 'string' &&
    (item.outcome === 'YES' || item.outcome === 'NO') &&
    typeof item.shares === 'string' && /^[1-9]\d*$/.test(item.shares);
}

export async function getPositions(accountId: string, signal: AbortSignal): Promise<Position[]> {
  const result = await request('/me/positions?include=question', {
    signal,
    headers: { 'X-Expected-User-Id': accountId },
  });
  if (typeof result !== 'object' || result === null || !('items' in result) ||
    !Array.isArray(result.items) || !result.items.every(isPosition)) {
    throw new ApiError('INVALID_RESPONSE', undefined, true);
  }
  return result.items;
}
