let csrfToken = '';
let csrfPromise: Promise<string> | null = null;

export async function ensureCsrfToken(forceRefresh = false): Promise<string> {
    if (csrfToken && !forceRefresh) {
        return csrfToken;
    }
    if (!forceRefresh && csrfPromise) {
        return csrfPromise;
    }
    csrfPromise = fetch('/csrf-token', { credentials: 'same-origin' })
        .then(async (res) => {
            if (!res.ok) throw new Error(`Failed to fetch CSRF token (${res.status})`);
            const data = (await res.json()) as { token?: string };
            csrfToken = data.token ?? '';
            return csrfToken;
        })
        .finally(() => {
            csrfPromise = null;
        });
    return csrfPromise;
}

export function getRequestHeaders({
    omitContentType = false,
}: {
    omitContentType?: boolean;
} = {}): Record<string, string> {
    const headers: Record<string, string> = {};
    if (!omitContentType) {
        headers['Content-Type'] = 'application/json';
    }
    if (csrfToken) {
        headers['X-CSRF-Token'] = csrfToken;
    }
    return headers;
}

export async function apiRequest<T = any>(
    url: string,
    options: RequestInit & { rawResponse?: boolean } = {},
): Promise<T> {
    await ensureCsrfToken();
    const isFormData = options.body instanceof FormData;
    const mergedHeaders: Record<string, string> = {
        ...getRequestHeaders({ omitContentType: isFormData }),
        ...(options.headers as Record<string, string> | undefined),
    };

    let response = await fetch(url, {
        credentials: 'same-origin',
        ...options,
        headers: mergedHeaders,
    });

    if (response.status === 403) {
        await ensureCsrfToken(true);
        mergedHeaders['X-CSRF-Token'] = csrfToken;
        response = await fetch(url, {
            credentials: 'same-origin',
            ...options,
            headers: mergedHeaders,
        });
    }

    if (options.rawResponse) {
        return response as unknown as T;
    }

    if (!response.ok) {
        const text = await response.text().catch(() => response.statusText);
        throw new Error(`HTTP ${response.status}: ${text || response.statusText}`);
    }

    if (response.status === 204) {
        return undefined as T;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
        return (await response.json()) as T;
    }
    return (await response.text()) as unknown as T;
}

export function apiPost<T = any>(url: string, body: unknown = {}): Promise<T> {
    return apiRequest<T>(url, {
        method: 'POST',
        body: body instanceof FormData ? body : JSON.stringify(body),
    });
}

export function apiGet<T = any>(url: string): Promise<T> {
    return apiRequest<T>(url, { method: 'GET' });
}
