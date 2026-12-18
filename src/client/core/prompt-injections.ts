export interface ExtensionPromptLike {
    position?: number;
    depth?: number;
    value?: string;
    role?: number;
}

export interface InjectionPromptLike {
    content?: string;
    role?: string;
    injection_depth?: number;
    injection_order?: number;
}

export interface InjectedMessage {
    role: string;
    content: string;
    injected?: boolean;
    [key: string]: unknown;
}

export interface PopulateInjectionOptions {
    maxDepth: number;
    inChatPosition: number;
    roleTypes: Readonly<Record<string, number>>;
    getExtensionPrompt: (depth: number, roleType: number) => Promise<string> | string;
    separator?: string;
    extensionPromptsOrder?: string;
}

/**
 * Returns the sorted unique integer depths of active IN_CHAT extension prompts.
 */
export function collectActiveExtensionPromptDepths(
    extensionPrompts: Readonly<Record<string, ExtensionPromptLike | null | undefined>>,
    inChatPosition: number,
    maxDepth: number,
): number[] {
    const depths = new Set<number>();
    for (const prompt of Object.values(extensionPrompts)) {
        if (!prompt || Number(prompt.position) !== inChatPosition || !prompt.value) {
            continue;
        }
        const depth = Number(prompt.depth ?? 0);
        if (!Number.isFinite(depth) || depth < 0) {
            continue;
        }
        depths.add(Math.min(Math.floor(depth), maxDepth));
    }
    return Array.from(depths).toSorted((a, b) => a - b);
}

/**
 * Returns the maximum depth of active IN_CHAT extension prompts (capped at `maxDepth`),
 * or `-1` when no active IN_CHAT extension prompts exist.
 */
export function getMaxExtensionPromptDepth(
    extensionPrompts: Readonly<Record<string, ExtensionPromptLike | null | undefined>>,
    inChatPosition: number,
    maxDepth: number,
): number {
    const depths = collectActiveExtensionPromptDepths(extensionPrompts, inChatPosition, maxDepth);
    return depths.length > 0 ? depths[depths.length - 1] : -1;
}

/**
 * Injects PromptManager in-chat prompts and IN_CHAT extension prompts into a reversed
 * message array (depth 0 = end of conversation) and returns the chronological message list.
 *
 * Scans only active depths instead of iterating `0..maxDepth` when no wildcard-depth
 * extension prompt is active.
 */
export async function populateInjectionPrompts<T extends InjectedMessage>(
    prompts: readonly InjectionPromptLike[],
    reversedMessages: T[],
    extensionPrompts: Readonly<Record<string, ExtensionPromptLike | null | undefined>>,
    options: PopulateInjectionOptions,
): Promise<Array<T | InjectedMessage>> {
    const {
        maxDepth,
        inChatPosition,
        roleTypes,
        getExtensionPrompt,
        separator = '\n',
        extensionPromptsOrder = '100',
    } = options;

    const activeDepths = new Set<number>();
    const promptsByDepth = new Map<number, InjectionPromptLike[]>();

    for (const prompt of prompts) {
        const depth = prompt.injection_depth;
        if (prompt.content && typeof depth === 'number' && Number.isInteger(depth) && depth >= 0 && depth <= maxDepth) {
            activeDepths.add(depth);
            let list = promptsByDepth.get(depth);
            if (!list) {
                list = [];
                promptsByDepth.set(depth, list);
            }
            list.push(prompt);
        }
    }

    const extensionDepths = new Set<number>();
    let hasWildcardExtensionDepth = false;
    for (const prompt of Object.values(extensionPrompts)) {
        if (!prompt || Number(prompt.position) !== inChatPosition || !prompt.value) {
            continue;
        }
        if (prompt.depth === undefined) {
            hasWildcardExtensionDepth = true;
            continue;
        }
        const depth = prompt.depth;
        if (typeof depth === 'number' && Number.isInteger(depth) && depth >= 0 && depth <= maxDepth) {
            activeDepths.add(depth);
            extensionDepths.add(depth);
        }
    }

    const sortedDepths = hasWildcardExtensionDepth
        ? Array.from({ length: maxDepth + 1 }, (_, i) => i)
        : Array.from(activeDepths).toSorted((a, b) => a - b);

    const messages: Array<T | InjectedMessage> = reversedMessages;
    let totalInsertedMessages = 0;
    const roles = ['system', 'user', 'assistant'] as const;

    for (const depth of sortedDepths) {
        const depthPrompts = promptsByDepth.get(depth) ?? [];
        const hasExtensionAtDepth = hasWildcardExtensionDepth || extensionDepths.has(depth);
        const roleMessages: InjectedMessage[] = [];

        const orderGroups: Record<string, InjectionPromptLike[]> = {
            [extensionPromptsOrder]: [],
        };
        for (const prompt of depthPrompts) {
            const order = String(prompt.injection_order ?? 100);
            if (!orderGroups[order]) {
                orderGroups[order] = [];
            }
            orderGroups[order].push(prompt);
        }

        const orders = Object.keys(orderGroups).toSorted((a, b) => Number(b) - Number(a));
        for (const order of orders) {
            const orderPrompts = orderGroups[order];
            for (const role of roles) {
                const rolePrompts = orderPrompts
                    .filter((prompt) => prompt.role === role)
                    .map((prompt) => prompt.content ?? '')
                    .join(separator);

                const extensionPrompt =
                    order === extensionPromptsOrder && hasExtensionAtDepth
                        ? await getExtensionPrompt(depth, roleTypes[role])
                        : '';
                const jointPrompt = [rolePrompts, extensionPrompt]
                    .filter((part) => Boolean(part))
                    .map((part) => part.trim())
                    .join(separator);

                if (jointPrompt.length > 0) {
                    roleMessages.push({ role, content: jointPrompt, injected: true });
                }
            }
        }

        if (roleMessages.length > 0) {
            const injectIdx = depth + totalInsertedMessages;
            messages.splice(injectIdx, 0, ...roleMessages);
            totalInsertedMessages += roleMessages.length;
        }
    }

    return messages.toReversed();
}
