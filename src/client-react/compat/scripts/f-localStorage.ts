export function SaveLocal(key: string, val: unknown): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, String(val ?? ''));
}

export function LoadLocal(key: string): string | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
}

export function LoadLocalBool(key: string): boolean {
    return LoadLocal(key) === 'true';
}

export function LoadLocalInt(key: string, fallback = 0): number {
    const raw = LoadLocal(key);
    if (raw === null) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isNaN(parsed) ? fallback : parsed;
}

export function LoadLocalFloat(key: string, fallback = 0): number {
    const raw = LoadLocal(key);
    if (raw === null) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isNaN(parsed) ? fallback : parsed;
}

export function DeleteLocal(key: string): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
}
