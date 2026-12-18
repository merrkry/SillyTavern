export const accountStorage = {
    getItem(key: string): string | null {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    },
    setItem(key: string, value: string): void {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(key, String(value));
        }
    },
    removeItem(key: string): void {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(key);
        }
    },
    clear(): void {
        if (typeof localStorage !== 'undefined') {
            localStorage.clear();
        }
    },
};

export default accountStorage;
