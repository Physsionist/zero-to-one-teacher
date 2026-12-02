export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof result === 'object' && result !== null && 'error' in result && typeof result.error === 'string'
      ? result.error : `The request failed (${response.status}). Please try again.`;
    throw new Error(message);
  }
  if (result === null) throw new Error('The server returned an unreadable response. Please try again.');
  return result as T;
}
