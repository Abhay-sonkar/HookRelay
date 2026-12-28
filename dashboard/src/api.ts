export type Delivery = {
  id: string; eventId: string; status: string; attemptsCount: number; createdAt: string;
};
export type Attempt = {
  id: string; attemptNumber: number; statusCode: number | null; errorCode: string | null;
  durationMs: number | null; responseExcerpt: string | null; startedAt: string;
};

export async function api<T>(key: string, path: string, body?: object): Promise<T> {
  const res = await fetch(`/api/v1/deliveries${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${key}`,
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json() as Promise<T>;
}
