import { DOMPurify, Handlebars } from '../lib.js';
import { applyLocale } from './i18n.js';

type CompiledTemplate = ReturnType<typeof Handlebars.compile>;
const localizeHtml = applyLocale as unknown as (html: string) => string;

/**
 * Cache for compiled Handlebars template functions keyed by template path.
 */
const TEMPLATE_CACHE = new Map<string, CompiledTemplate>();

/**
 * In-flight template fetches keyed by template path to deduplicate concurrent requests.
 */
const PENDING_TEMPLATES = new Map<string, Promise<CompiledTemplate>>();

/**
 * Loads a URL content using XMLHttpRequest synchronously.
 * @param {string} url URL to load synchronously
 * @returns {string} Response text
 */
function getUrlSync(url: string): string {
    console.debug('Loading URL synchronously', url);
    const request = new XMLHttpRequest();
    request.open('GET', url, false); // `false` makes the request synchronous
    request.send();

    if (request.status >= 200 && request.status < 300) {
        return request.responseText;
    }

    throw new Error(`Error loading ${url}: ${request.status} ${request.statusText}`);
}

/**
 * Loads a URL content asynchronously.
 * @param {string} url URL to load asynchronously
 * @returns {Promise<string>} Response text
 */
async function getUrlAsync(url: string): Promise<string> {
    const response = await fetch(url);
    if (response.ok) {
        return response.text();
    }

    throw new Error(`Error loading ${url}: ${response.status} ${response.statusText}`);
}

/**
 * Fetches and compiles a Handlebars template asynchronously, reusing cached or in-flight compilations.
 * @param {string} pathToTemplate Resolved path to the template file
 * @returns {Promise<CompiledTemplate>} Compiled Handlebars template function
 */
function fetchTemplateAsync(pathToTemplate: string): Promise<CompiledTemplate> {
    const cached = TEMPLATE_CACHE.get(pathToTemplate);
    if (cached) {
        return Promise.resolve(cached);
    }

    const pending = PENDING_TEMPLATES.get(pathToTemplate);
    if (pending) {
        return pending;
    }

    const loadPromise = getUrlAsync(pathToTemplate)
        .then((templateContent) => {
            const compiled = Handlebars.compile(templateContent);
            TEMPLATE_CACHE.set(pathToTemplate, compiled);
            return compiled;
        })
        .finally(() => {
            PENDING_TEMPLATES.delete(pathToTemplate);
        });

    PENDING_TEMPLATES.set(pathToTemplate, loadPromise);
    return loadPromise;
}

/**
 * Fetches and compiles a Handlebars template synchronously, reusing cached compilations.
 * @param {string} pathToTemplate Resolved path to the template file
 * @returns {CompiledTemplate} Compiled Handlebars template function
 */
function fetchTemplateSync(pathToTemplate: string): CompiledTemplate {
    let template = TEMPLATE_CACHE.get(pathToTemplate);
    if (!template) {
        const templateContent = getUrlSync(pathToTemplate);
        template = Handlebars.compile(templateContent);
        TEMPLATE_CACHE.set(pathToTemplate, template);
    }
    return template;
}

/**
 * Renders a Handlebars template asynchronously.
 * @param {string} templateId ID of the template to render
 * @param {Record<string, any>} templateData The data to pass to the template
 * @param {boolean} sanitize Should the template be sanitized with DOMPurify
 * @param {boolean} localize Should the template be localized
 * @param {boolean} fullPath Should the template ID be treated as a full path or a relative path
 * @returns {Promise<string>} Rendered template
 */
export async function renderTemplateAsync(templateId, templateData = {}, sanitize = true, localize = true, fullPath = false) {
    try {
        const pathToTemplate = fullPath ? templateId : `/scripts/templates/${templateId}.html`;
        const template = await fetchTemplateAsync(pathToTemplate);
        let result = template(templateData);

        if (sanitize) {
            result = DOMPurify.sanitize(result);
        }

        if (localize) {
            result = localizeHtml(result);
        }

        return result;
    } catch (err) {
        console.error('Error rendering template', templateId, templateData, err);
        toastr.error('Check the DevTools console for more information.', 'Error rendering template');
    }
}

/**
 * Renders a Handlebars template synchronously.
 * @param {string} templateId ID of the template to render
 * @param {Record<string, any>} templateData The data to pass to the template
 * @param {boolean} sanitize Should the template be sanitized with DOMPurify
 * @param {boolean} localize Should the template be localized
 * @param {boolean} fullPath Should the template ID be treated as a full path or a relative path
 * @returns {string} Rendered template
 *
 * @deprecated Use renderTemplateAsync instead.
 */
export function renderTemplate(templateId, templateData = {}, sanitize = true, localize = true, fullPath = false) {
    try {
        const pathToTemplate = fullPath ? templateId : `/scripts/templates/${templateId}.html`;
        const template = fetchTemplateSync(pathToTemplate);
        let result = template(templateData);

        if (sanitize) {
            result = DOMPurify.sanitize(result);
        }

        if (localize) {
            result = localizeHtml(result);
        }

        return result;
    } catch (err) {
        console.error('Error rendering template', templateId, templateData, err);
        toastr.error('Check the DevTools console for more information.', 'Error rendering template');
    }
}
