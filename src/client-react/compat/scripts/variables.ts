import { saveMetadataDebounced, saveSettingsDebounced } from '../../services/runtime.js';
import { useAppStore } from '../../stores/useAppStore.js';

function getLocalStore(): Record<string, any> {
    const state = useAppStore.getState();
    const meta = state.chat_metadata || {};
    if (!meta.variables || typeof meta.variables !== 'object') {
        const nextMeta = { ...meta, variables: {} };
        state.patchState({ chat_metadata: nextMeta });
        return nextMeta.variables;
    }
    return meta.variables;
}

function getGlobalStore(): Record<string, any> {
    const state = useAppStore.getState();
    const ext = state.extension_settings || {};
    if (!ext.variables || typeof ext.variables !== 'object') {
        const nextVars = { global: {} };
        state.updateExtensionSettings({ variables: nextVars });
        return nextVars.global;
    }
    if (!ext.variables.global || typeof ext.variables.global !== 'object') {
        ext.variables.global = {};
    }
    return ext.variables.global;
}

export function getLocalVariable(name: string, { index }: { index?: string | number } = {}): any {
    const store = getLocalStore();
    const val = store[name];
    if (index !== undefined && val !== undefined) {
        try {
            const parsed = typeof val === 'string' ? JSON.parse(val) : val;
            return parsed?.[index];
        } catch {
            return undefined;
        }
    }
    return val;
}

export function setLocalVariable(name: string, value: any, { index }: { index?: string | number } = {}): any {
    const state = useAppStore.getState();
    const meta = state.chat_metadata || {};
    const vars = { ...meta.variables };
    if (index !== undefined) {
        let container: any = {};
        try {
            container = typeof vars[name] === 'string' ? JSON.parse(vars[name]) : (vars[name] ?? {});
        } catch {
            container = {};
        }
        container[index] = value;
        vars[name] = JSON.stringify(container);
    } else {
        vars[name] = value;
    }
    state.patchState({ chat_metadata: { ...meta, variables: vars } });
    saveMetadataDebounced();
    return vars[name];
}

export function deleteLocalVariable(name: string): void {
    const state = useAppStore.getState();
    const meta = state.chat_metadata || {};
    const vars = { ...meta.variables };
    delete vars[name];
    state.patchState({ chat_metadata: { ...meta, variables: vars } });
    saveMetadataDebounced();
}

export function existsLocalVariable(name: string): boolean {
    const store = getLocalStore();
    return Object.hasOwn(store, name);
}

export function getGlobalVariable(name: string, { index }: { index?: string | number } = {}): any {
    const store = getGlobalStore();
    const val = store[name];
    if (index !== undefined && val !== undefined) {
        try {
            const parsed = typeof val === 'string' ? JSON.parse(val) : val;
            return parsed?.[index];
        } catch {
            return undefined;
        }
    }
    return val;
}

export function setGlobalVariable(name: string, value: any, { index }: { index?: string | number } = {}): any {
    const state = useAppStore.getState();
    const prevGlobal = { ...state.extension_settings?.variables?.global };
    if (index !== undefined) {
        let container: any = {};
        try {
            container = typeof prevGlobal[name] === 'string' ? JSON.parse(prevGlobal[name]) : (prevGlobal[name] ?? {});
        } catch {
            container = {};
        }
        container[index] = value;
        prevGlobal[name] = JSON.stringify(container);
    } else {
        prevGlobal[name] = value;
    }
    state.updateExtensionSettings({
        variables: { ...state.extension_settings?.variables, global: prevGlobal },
    });
    saveSettingsDebounced();
    return prevGlobal[name];
}

export function deleteGlobalVariable(name: string): void {
    const state = useAppStore.getState();
    const prevGlobal = { ...state.extension_settings?.variables?.global };
    delete prevGlobal[name];
    state.updateExtensionSettings({
        variables: { ...state.extension_settings?.variables, global: prevGlobal },
    });
    saveSettingsDebounced();
}

export function existsGlobalVariable(name: string): boolean {
    const store = getGlobalStore();
    return Object.hasOwn(store, name);
}

function addValues(current: any, value: any): any {
    const curNum = Number(current);
    const valNum = Number(value);
    if (current !== undefined && current !== '' && !Number.isNaN(curNum) && !Number.isNaN(valNum)) {
        return curNum + valNum;
    }
    return `${current ?? ''}${value ?? ''}`;
}

export function addLocalVariable(name: string, value: any): any {
    return setLocalVariable(name, addValues(getLocalVariable(name), value));
}

export function addGlobalVariable(name: string, value: any): any {
    return setGlobalVariable(name, addValues(getGlobalVariable(name), value));
}

export function incrementLocalVariable(name: string): any {
    return setLocalVariable(name, (Number(getLocalVariable(name)) || 0) + 1);
}

export function incrementGlobalVariable(name: string): any {
    return setGlobalVariable(name, (Number(getGlobalVariable(name)) || 0) + 1);
}

export function decrementLocalVariable(name: string): any {
    return setLocalVariable(name, (Number(getLocalVariable(name)) || 0) - 1);
}

export function decrementGlobalVariable(name: string): any {
    return setGlobalVariable(name, (Number(getGlobalVariable(name)) || 0) - 1);
}

export function resolveVariable(name: string): any {
    if (existsLocalVariable(name)) return getLocalVariable(name);
    if (existsGlobalVariable(name)) return getGlobalVariable(name);
    return undefined;
}

export function getVariableMacros(): Record<string, any> {
    return {
        ...getGlobalStore(),
        ...getLocalStore(),
    };
}

export function parseBooleanOperands(left: any, right: any): [any, any] {
    const lNum = Number(left);
    const rNum = Number(right);
    if (left !== '' && right !== '' && !Number.isNaN(lNum) && !Number.isNaN(rNum)) {
        return [lNum, rNum];
    }
    return [String(left ?? ''), String(right ?? '')];
}

export function evalBoolean(rule: string, left: any, right: any): boolean {
    const [a, b] = parseBooleanOperands(left, right);
    switch (rule) {
        case 'eq':
            return a === b;
        case 'neq':
            return a !== b;
        case 'gt':
            return a > b;
        case 'gte':
            return a >= b;
        case 'lt':
            return a < b;
        case 'lte':
            return a <= b;
        case 'in':
            return String(a).includes(String(b));
        case 'nin':
            return !String(a).includes(String(b));
        default:
            return Boolean(a);
    }
}

export function registerVariableCommands(): void {}
