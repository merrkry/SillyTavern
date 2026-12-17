import DOMPurify from 'dompurify';
import Handlebars from 'handlebars';

const templateCache = new Map<string, string>();

function normalizeTemplateUrl(templateId: string, isExtension = false): string {
    if (templateId.startsWith('/') || templateId.startsWith('http://') || templateId.startsWith('https://')) {
        return templateId;
    }
    if (isExtension) {
        return `/${templateId.replace(/^\/+/, '')}`;
    }
    const clean = templateId.replace(/\.html$/i, '');
    return `/scripts/templates/${clean}.html`;
}

export async function renderTemplateAsync(
    templateId: string,
    templateData: Record<string, any> = {},
    sanitize = true,
    _localize = true,
    isExtension = false,
): Promise<string> {
    const url = normalizeTemplateUrl(templateId, isExtension);
    let raw = templateCache.get(url);
    if (raw === undefined) {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) {
            throw new Error(`Failed to fetch template "${url}" (${res.status})`);
        }
        raw = await res.text();
        templateCache.set(url, raw);
    }

    const compiled = Handlebars.compile(raw)(templateData);
    return sanitize ? String(DOMPurify.sanitize(compiled)) : compiled;
}

export function renderTemplate(
    templateId: string,
    templateData: Record<string, any> = {},
    sanitize = true,
    _localize = true,
    isExtension = false,
): string {
    const url = normalizeTemplateUrl(templateId, isExtension);
    const cached = templateCache.get(url);
    if (cached !== undefined) {
        const compiled = Handlebars.compile(cached)(templateData);
        return sanitize ? String(DOMPurify.sanitize(compiled)) : compiled;
    }
    console.warn(`renderTemplate (sync) cache miss for "${url}". Use renderTemplateAsync instead.`);
    return '';
}
