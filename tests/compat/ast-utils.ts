import fs from 'node:fs';
import path from 'node:path';
import { parseSync } from 'vite';

export interface StaticExportInfo {
    named: string[];
    starSources: string[];
}

export interface ModuleSource {
    filename: string;
    code: string;
}

/**
 * Extracts static runtime (non-type) exports and `export * from '...'` specifiers
 * from a JS/TS module using Vite's native Oxc parser.
 */
export function extractStaticExports(filename: string, code: string): StaticExportInfo {
    const parsed = parseSync(filename, code);
    const named = new Set<string>();
    const starSources: string[] = [];

    for (const exp of parsed.module.staticExports) {
        for (const entry of exp.entries) {
            if (entry.isType) {
                continue;
            }
            if (entry.exportName.kind === 'Default') {
                named.add('default');
            } else if (entry.exportName.kind === 'Name' && entry.exportName.name) {
                named.add(entry.exportName.name);
            } else if (
                entry.exportName.kind === 'None' &&
                entry.importName.kind === 'AllButDefault' &&
                entry.moduleRequest?.value
            ) {
                starSources.push(entry.moduleRequest.value);
            }
        }
    }

    return {
        named: [...named].toSorted(),
        starSources,
    };
}

/**
 * Resolves a relative ESM module specifier (e.g. `./foo.js`, `../core/bar.js`)
 * against a virtual POSIX module path (e.g. `/scripts/utils.js`).
 */
export function resolveRelativeModulePath(fromModPath: string, specifier: string): string | null {
    if (!specifier.startsWith('.')) {
        return null;
    }
    const baseDir = path.posix.dirname(fromModPath);
    const joined = path.posix.normalize(path.posix.join(baseDir, specifier));
    return joined.startsWith('/') ? joined : `/${joined}`;
}

/**
 * Recursively resolves all runtime named exports of `modPath`, expanding any
 * `export * from '...'` re-exports (omitting `default` from star re-exports per ESM spec).
 */
export function resolveModuleExports(
    modPath: string,
    getSource: (modulePath: string) => ModuleSource | null,
    visited: Set<string> = new Set(),
): string[] {
    if (visited.has(modPath)) {
        return [];
    }
    visited.add(modPath);

    const source = getSource(modPath);
    if (!source) {
        return [];
    }

    const { named, starSources } = extractStaticExports(source.filename, source.code);
    const exportsSet = new Set<string>(named);

    for (const specifier of starSources) {
        const targetModPath = resolveRelativeModulePath(modPath, specifier);
        if (!targetModPath) {
            continue;
        }
        const reExported = resolveModuleExports(targetModPath, getSource, visited);
        for (const exportName of reExported) {
            if (exportName !== 'default') {
                exportsSet.add(exportName);
            }
        }
    }

    return [...exportsSet].toSorted();
}

/**
 * Extracts all property keys returned by `export function getContext() { return { ... }; }`
 * using Vite's Oxc AST parser.
 */
export function extractContextKeys(filename: string, code: string): string[] {
    const parsed = parseSync(filename, code);
    const keys = new Set<string>();

    for (const stmt of parsed.program.body) {
        const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
        if (decl?.type !== 'FunctionDeclaration' || decl.id?.name !== 'getContext' || !decl.body) {
            continue;
        }
        for (const bodyStmt of decl.body.body) {
            if (bodyStmt.type !== 'ReturnStatement' || bodyStmt.argument?.type !== 'ObjectExpression') {
                continue;
            }
            for (const prop of bodyStmt.argument.properties) {
                if (prop.type !== 'Property') {
                    continue;
                }
                if (prop.key.type === 'Identifier') {
                    keys.add(prop.key.name);
                } else if (prop.key.type === 'Literal' && prop.key.value !== null && prop.key.value !== undefined) {
                    keys.add(String(prop.key.value));
                }
            }
        }
    }

    return [...keys].toSorted();
}

/**
 * Extracts all element `id="..."` attribute values from an HTML document.
 */
export function extractHtmlIds(html: string): Set<string> {
    const ids = new Set<string>();
    for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
        if (match[1]) {
            ids.add(match[1]);
        }
    }
    return ids;
}

/**
 * Maps public ESM module paths (`/script.js`, `/lib.js`, `/scripts/.../*.js`)
 * to their TypeScript source files under `src/client/`.
 */
export function collectClientSourceModules(clientRoot: string): Map<string, string> {
    const modules = new Map<string, string>();

    const topEntries: Array<[string, string]> = [
        ['/script.js', path.join(clientRoot, 'script.ts')],
        ['/lib.js', path.join(clientRoot, 'lib.ts')],
    ];
    for (const [modPath, fullPath] of topEntries) {
        if (fs.existsSync(fullPath)) {
            modules.set(modPath, fullPath);
        }
    }

    const scriptsDir = path.join(clientRoot, 'scripts');
    const walk = (dir: string): void => {
        if (!fs.existsSync(dir)) {
            return;
        }
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
                const rel = path.relative(clientRoot, fullPath).replace(/\.ts$/, '.js').split(path.sep).join('/');
                modules.set(`/${rel}`, fullPath);
            }
        }
    };
    walk(scriptsDir);

    return modules;
}

/**
 * Resolves a virtual client module path (including `../core/*.js` helper modules)
 * to its backing `.ts` or `.js` file under `src/client/`.
 */
export function readClientSourceModule(clientRoot: string, modPath: string): ModuleSource | null {
    const relNoLeadingSlash = modPath.replace(/^\/+/, '');
    const candidates = [
        path.join(clientRoot, relNoLeadingSlash.replace(/\.js$/, '.ts')),
        path.join(clientRoot, relNoLeadingSlash),
    ];
    for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return {
                filename: candidate,
                code: fs.readFileSync(candidate, 'utf8'),
            };
        }
    }
    return null;
}
