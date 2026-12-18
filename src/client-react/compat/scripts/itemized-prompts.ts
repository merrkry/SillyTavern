export const itemizedPrompts: any[] = [];

export function getItemizedPrompt(mesId: number): any {
    return itemizedPrompts[mesId] ?? null;
}

export function setItemizedPrompt(mesId: number, data: any): void {
    itemizedPrompts[mesId] = data;
}
