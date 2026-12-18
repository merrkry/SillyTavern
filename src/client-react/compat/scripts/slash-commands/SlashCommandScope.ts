export class SlashCommandScope {
    parent: SlashCommandScope | null;
    variables: Record<string, any> = {};
    pipe = '';

    constructor(parent: SlashCommandScope | null = null) {
        this.parent = parent;
    }

    existsVariable(key: string): boolean {
        if (Object.hasOwn(this.variables, key)) return true;
        return this.parent ? this.parent.existsVariable(key) : false;
    }

    existsVariableInScope(key: string): boolean {
        return Object.hasOwn(this.variables, key);
    }

    getVariable(key: string): any {
        if (Object.hasOwn(this.variables, key)) return this.variables[key];
        return this.parent ? this.parent.getVariable(key) : undefined;
    }

    letVariable(key: string, value: any = ''): void {
        this.variables[key] = value;
    }

    setVariable(key: string, value: any): void {
        if (Object.hasOwn(this.variables, key) || !this.parent?.existsVariable(key)) {
            this.variables[key] = value;
        } else {
            this.parent.setVariable(key, value);
        }
    }

    getMacro(key: string): any {
        return this.getVariable(key);
    }
}

export default SlashCommandScope;
