let currentLocale = typeof navigator !== 'undefined' ? navigator.language || 'en' : 'en';
const localeStore: Record<string, Record<string, string>> = {};

export function getCurrentLocale(): string {
    return currentLocale;
}

export function addLocaleData(locale: string, data: Record<string, string>): void {
    if (!locale || !data || typeof data !== 'object') return;
    localeStore[locale] = { ...localeStore[locale], ...data };
}

export function translate(text: string, key?: string): string {
    if (!text) return '';
    const dict = localeStore[currentLocale] || localeStore[currentLocale.split('-')[0]];
    if (dict) {
        if (key && dict[key]) return dict[key];
        if (dict[text]) return dict[text];
    }
    return text;
}

export function t(strings: TemplateStringsArray | string, ...values: any[]): string {
    if (typeof strings === 'string') {
        return translate(strings);
    }
    let raw = '';
    for (let i = 0; i < strings.length; i++) {
        raw += strings[i];
        if (i < values.length) {
            raw += `\${${i}}`;
        }
    }
    let translated = translate(raw);
    for (let i = 0; i < values.length; i++) {
        translated = translated.replaceAll(`\${${i}}`, String(values[i] ?? ''));
    }
    return translated;
}

export function applyLocale(_root?: ParentNode): void {
    // React renders localized strings directly.
}

export async function initLocales(): Promise<void> {
    if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('language');
        if (stored) currentLocale = stored;
    }
}
