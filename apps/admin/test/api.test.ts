import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, clearAuthToken, getAuthToken, setAuthToken } from '../src/lib/api';

describe('admin api client', () => {
  afterEach(() => {
    clearAuthToken();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('attaches Authorization bearer token when present', async () => {
    setAuthToken('jwt-demo');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest<{ ok: boolean }>('/api/admin/auth/me');

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer jwt-demo');
  });

  it('sets JSON content-type when request has a body', async () => {
    clearAuthToken();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 't' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('throws ApiError with server message on non-2xx', async () => {
    clearAuthToken();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: '用户名或密码错误' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(
      apiRequest('/api/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'x', password: 'y' }),
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: '用户名或密码错误',
    } satisfies Partial<ApiError>);
  });

  it('getAuthToken returns null after clear', () => {
    setAuthToken('temp');
    expect(getAuthToken()).toBe('temp');
    clearAuthToken();
    expect(getAuthToken()).toBeNull();
  });
});
