/**
 * Pure, strictly typed variable store and boolean comparison engine.
 * Extracted from `src/client/scripts/variables.ts` to remove local/global duplication
 * and enable direct unit testing without DOM or slash-command runtime globals.
 */

export type VariableRecord = Record<string, unknown>;

export interface VariableReadArgs {
    key?: string;
    index?: string | number;
}

export interface VariableWriteArgs {
    index?: string | number;
    as?: string;
}

export interface VariableLookup {
    hasScope?: (name: string) => boolean;
    getScope?: (name: string) => unknown;
    hasLocal: (name: string) => boolean;
    getLocal: (name: string) => unknown;
    hasGlobal: (name: string) => boolean;
    getGlobal: (name: string) => unknown;
}

export type ConvertValueTypeFn = (value: unknown, type: string | undefined) => unknown;

/**
 * Checks whether a string value represents a truthy boolean literal (`on`, `true`, `1`).
 */
export function isTrueBoolean(arg: unknown): boolean {
    if (typeof arg !== 'string') {
        return false;
    }
    const normalized = arg.trim().toLowerCase();
    return normalized === 'on' || normalized === 'true' || normalized === '1';
}

/**
 * Checks whether a string value represents a falsy boolean literal (`off`, `false`, `0`).
 */
export function isFalseBoolean(arg: unknown): boolean {
    if (typeof arg !== 'string') {
        return false;
    }
    const normalized = arg.trim().toLowerCase();
    return normalized === 'off' || normalized === 'false' || normalized === '0';
}

/**
 * Reads a variable from a backing key-value store, optionally indexing into JSON arrays/objects
 * and coercing numeric strings to numbers (matching SillyTavern variable semantics).
 */
export function readVariable(store: VariableRecord | undefined, name: string, args: VariableReadArgs = {}): unknown {
    let value: unknown = store?.[args.key ?? name];

    if (args.index !== undefined) {
        try {
            const parsed = JSON.parse(String(value)) as Record<string | number, unknown>;
            const numIndex = Number(args.index);
            value = Number.isNaN(numIndex) ? parsed[String(args.index)] : parsed[numIndex];
            if (typeof value === 'object') {
                value = JSON.stringify(value);
            }
        } catch {
            // Preserve raw value if JSON parsing or property indexing fails.
        }
    }

    const isBlankString = typeof value === 'string' && value.trim() === '';
    if (isBlankString || Number.isNaN(Number(value))) {
        return value || '';
    }
    return Number(value);
}

/**
 * Writes a variable to a backing key-value store, supporting optional indexed writes into
 * JSON arrays/objects with custom type conversion.
 */
export function writeVariable(
    store: VariableRecord,
    name: string,
    value: unknown,
    args: VariableWriteArgs = {},
    convertType: ConvertValueTypeFn = (raw) => raw,
): unknown {
    if (!name) {
        throw new Error('Variable name cannot be empty or undefined.');
    }

    if (args.index !== undefined) {
        try {
            let parsed = JSON.parse(String(store[name] ?? 'null')) as
                | Record<string | number, unknown>
                | unknown[]
                | null;
            const numIndex = Number(args.index);
            if (Number.isNaN(numIndex)) {
                if (parsed === null) {
                    parsed = {};
                }
                (parsed as Record<string, unknown>)[String(args.index)] = convertType(value, args.as);
            } else {
                if (parsed === null) {
                    parsed = [];
                }
                (parsed as Record<number, unknown>)[numIndex] = convertType(value, args.as);
            }
            store[name] = JSON.stringify(parsed);
        } catch {
            // Preserve existing variable if JSON parsing or indexed assignment fails.
        }
    } else {
        store[name] = value;
    }

    return value;
}

/**
 * Adds a value to a variable: appends to JSON arrays, adds numerically when both sides are numeric,
 * or concatenates as strings otherwise.
 */
export function addVariableValue(
    store: VariableRecord,
    name: string,
    value: unknown,
): { value: unknown; updated: boolean } {
    const currentValue = readVariable(store, name) || 0;

    try {
        const parsedValue = JSON.parse(String(currentValue)) as unknown;
        if (Array.isArray(parsedValue)) {
            parsedValue.push(value);
            writeVariable(store, name, JSON.stringify(parsedValue));
            return { value: parsedValue, updated: true };
        }
    } catch {
        // Not a JSON array; fall through to numeric/string addition.
    }

    const increment = Number(value);
    if (Number.isNaN(increment) || Number.isNaN(Number(currentValue))) {
        const stringValue = `${String(currentValue || '')}${String(value)}`;
        writeVariable(store, name, stringValue);
        return { value: stringValue, updated: true };
    }

    const newValue = Number(currentValue) + increment;
    if (Number.isNaN(newValue)) {
        return { value: '', updated: false };
    }

    writeVariable(store, name, newValue);
    return { value: newValue, updated: true };
}

/**
 * Resolves a single boolean operand candidate following SillyTavern precedence:
 * numeric literal -> scoped variable -> local variable -> global variable -> string literal.
 */
export function resolveBooleanOperand(operand: unknown, lookup: VariableLookup): unknown {
    if (operand === undefined) {
        return undefined;
    }
    if (operand === '') {
        return '';
    }

    const operandNumber = typeof operand === 'string' && operand.trim().length > 0 ? Number(operand) : Number.NaN;
    if (!Number.isNaN(operandNumber)) {
        return operandNumber;
    }

    const key = String(operand);
    if (lookup.hasScope?.(key)) {
        return lookup.getScope?.(key) ?? '';
    }

    if (lookup.hasLocal(key)) {
        return lookup.getLocal(key) ?? '';
    }

    if (lookup.hasGlobal(key)) {
        return lookup.getGlobal(key) ?? '';
    }

    return key || '';
}

/**
 * Evaluates a SillyTavern boolean comparison rule (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`, `not`).
 */
export function evalBooleanRule(rule: string | undefined, a: unknown, b: unknown): boolean {
    if (a === undefined) {
        throw new Error('Left operand is not provided');
    }

    // Unary truthy / falsy check when right-hand operand is omitted.
    if (b === undefined) {
        switch (rule) {
            case undefined:
            case 'not': {
                const resultOnTruthy = rule !== 'not';
                if (isTrueBoolean(String(a))) {
                    return resultOnTruthy;
                }
                if (isFalseBoolean(String(a))) {
                    return !resultOnTruthy;
                }
                return a ? resultOnTruthy : !resultOnTruthy;
            }
            default:
                throw new Error(
                    `Unknown boolean comparison rule for truthy check. If right operand is not provided, the rule must not provided or be 'not'. Provided: ${rule}`,
                );
        }
    }

    const effectiveRule = rule ?? 'eq';

    if (typeof a === 'number' && typeof b === 'number') {
        switch (effectiveRule) {
            case 'gt':
                return a > b;
            case 'gte':
                return a >= b;
            case 'lt':
                return a < b;
            case 'lte':
                return a <= b;
            case 'eq':
                return a === b;
            case 'neq':
                return a !== b;
            case 'in':
            case 'nin':
                console.debug(
                    `Boolean comparison rule '${effectiveRule}' is not supported for type number. Falling back to string comparison.`,
                );
                break;
            default:
                throw new Error(
                    `Unknown boolean comparison rule for type number. Accepted: gt, gte, lt, lte, eq, neq. Provided: ${effectiveRule}`,
                );
        }
    }

    const aString = (typeof a === 'string' ? a : JSON.stringify(a)).toLowerCase();
    const bString = (typeof b === 'string' ? b : JSON.stringify(b)).toLowerCase();

    switch (effectiveRule) {
        case 'in':
            return aString.includes(bString);
        case 'nin':
            return !aString.includes(bString);
        case 'eq':
            return aString === bString;
        case 'neq':
            return aString !== bString;
        default:
            throw new Error(
                `Unknown boolean comparison rule for type string. Accepted: in, nin, eq, neq. Provided: ${effectiveRule}`,
            );
    }
}
