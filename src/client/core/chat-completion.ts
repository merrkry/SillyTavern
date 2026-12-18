/**
 * Strictly typed Chat Completion message graph, token budgeter, and system-message squasher.
 * Pure, DOM-free core engine extracted from `src/client/scripts/openai.ts`.
 */

export type CountTokenAsyncFn = (messages: object[] | object, full?: boolean) => Promise<number>;

export interface ChatMessagePayload {
    role: string;
    content: string | unknown[];
    name?: string;
    tool_calls?: unknown[];
    tool_call_id?: string;
    signature?: string;
    reasoning?: string;
}

export class TokenHandler {
    countTokenAsyncFn: CountTokenAsyncFn;
    counts: Record<string, number>;

    constructor(countTokenAsyncFn: CountTokenAsyncFn) {
        this.countTokenAsyncFn = countTokenAsyncFn;
        this.counts = {
            start_chat: 0,
            prompt: 0,
            bias: 0,
            nudge: 0,
            jailbreak: 0,
            impersonate: 0,
            examples: 0,
            conversation: 0,
        };
    }

    getCounts(): Record<string, number> {
        return this.counts;
    }

    resetCounts(): void {
        for (const key of Object.keys(this.counts)) {
            this.counts[key] = 0;
        }
    }

    setCounts(counts: Record<string, number>): void {
        this.counts = counts;
    }

    uncount(value: number, type: string): void {
        this.counts[type] = (this.counts[type] ?? 0) - value;
    }

    async countAsync(messages: object | unknown[], full?: boolean, type?: string): Promise<number> {
        const tokenCount = await this.countTokenAsyncFn(messages, full);
        if (type !== undefined) {
            this.counts[type] = (this.counts[type] ?? 0) + tokenCount;
        }
        return tokenCount;
    }

    getTokensForIdentifier(identifier: string): number {
        return this.counts[identifier] ?? 0;
    }

    getTotal(): number {
        return Object.values(this.counts).reduce((sum, count) => sum + (Number.isNaN(count) ? 0 : count), 0);
    }

    log(): void {
        console.table({ ...this.counts, total: this.getTotal() });
    }
}

export class IdentifierNotFoundError extends Error {
    constructor(identifier: string) {
        super(`Identifier ${identifier} not found.`);
        this.name = 'IdentifierNotFoundError';
    }
}

export class TokenBudgetExceededError extends Error {
    constructor(identifier = '') {
        super(`Token budged exceeded. Message: ${identifier}`);
        this.name = 'TokenBudgetExceeded';
    }
}

export class InvalidCharacterNameError extends Error {
    constructor(identifier = '') {
        super(`Invalid character name. Message: ${identifier}`);
        this.name = 'InvalidCharacterName';
    }
}

/**
 * Pure domain base class for a chat completion message node.
 * Extended by `Message` in `src/client/scripts/openai.ts` with media/tokenizer adapters.
 */
export class ChatMessageBase {
    static tokensPerImage = 85;

    tokens = 0;
    identifier: string;
    role: string;
    content: string | unknown[];
    name?: string;
    tool_call: unknown = null;
    tool_calls: unknown[] | null = null;
    signature: string | null = null;
    reasoning: string | null = null;

    constructor(role: string, content: string | unknown[], identifier: string) {
        this.identifier = identifier;
        this.role = role;
        this.content = content;

        if (!this.role) {
            console.log(`Message role not set, defaulting to 'system' for identifier '${this.identifier}'`);
            this.role = 'system';
        }
    }

    ensureContentIsArray(): unknown[] {
        const textContent = this.content;
        if (!Array.isArray(this.content)) {
            this.content = [];
            if (typeof textContent === 'string') {
                this.content.push({ type: 'text', text: textContent });
            }
        }
        return this.content;
    }

    getTokens(): number {
        return this.tokens;
    }

    toChatPayload(): ChatMessagePayload | null {
        if (!this.content && !this.tool_calls) {
            return null;
        }
        return {
            role: this.role,
            content: this.content,
            ...(this.name ? { name: this.name } : {}),
            ...(this.tool_calls ? { tool_calls: this.tool_calls } : {}),
            ...(this.role === 'tool' ? { tool_call_id: this.identifier } : {}),
            ...(this.signature ? { signature: this.signature } : {}),
            ...(this.reasoning ? { reasoning: this.reasoning } : {}),
        };
    }
}

export type MessageCollectionItem = ChatMessageBase | MessageCollection;

export class MessageCollection {
    collection: MessageCollectionItem[] = [];
    identifier: string;

    constructor(identifier: string, ...items: MessageCollectionItem[]) {
        for (const item of items) {
            if (!(item instanceof ChatMessageBase || item instanceof MessageCollection)) {
                throw new Error('Only Message and MessageCollection instances can be added to MessageCollection');
            }
        }
        this.collection.push(...items);
        this.identifier = identifier;
    }

    getChat(): ChatMessagePayload[] {
        const result: ChatMessagePayload[] = [];
        for (const item of this.collection) {
            if (item instanceof MessageCollection) {
                result.push(...item.getChat());
            } else {
                const payload = item.toChatPayload();
                if (payload) {
                    result.push(payload);
                }
            }
        }
        return result;
    }

    getCollection(): MessageCollectionItem[] {
        return this.collection;
    }

    add(item: MessageCollectionItem): void {
        this.collection.push(item);
    }

    getItemByIdentifier(identifier: string): MessageCollectionItem | undefined {
        return this.collection.find((item) => item?.identifier === identifier);
    }

    hasItemWithIdentifier(identifier: string): boolean {
        return this.collection.some((item) => item?.identifier === identifier);
    }

    getTokens(): number {
        let tokens = 0;
        for (const item of this.collection) {
            tokens += item.getTokens();
        }
        return tokens;
    }

    flatten(): ChatMessageBase[] {
        const result: ChatMessageBase[] = [];
        for (const item of this.collection) {
            if (item instanceof MessageCollection) {
                result.push(...item.flatten());
            } else {
                result.push(item);
            }
        }
        return result;
    }
}

const SQUASH_EXCLUDE_IDENTIFIERS = new Set(['newMainChat', 'newChat', 'groupNudge']);

function isSquashableSystemMessage(message: ChatMessageBase): boolean {
    return !SQUASH_EXCLUDE_IDENTIFIERS.has(message.identifier) && message.role === 'system' && !message.name;
}

/**
 * OpenAI-compatible chat completion builder with token budgeting and system-message squashing.
 */
export class ChatCompletion {
    tokenBudget = 0;
    messages: MessageCollection;
    loggingEnabled = false;
    overriddenPrompts: string[] = [];

    constructor() {
        this.messages = new MessageCollection('root');
    }

    async squashSystemMessages(): Promise<void> {
        const flattened = this.messages.flatten();

        let lastMessage: ChatMessageBase | null = null;
        let pendingParts: string[] | null = null;
        const squashedMessages: ChatMessageBase[] = [];

        const flushPending = (): void => {
            if (lastMessage && pendingParts && pendingParts.length > 1) {
                lastMessage.content = pendingParts.join('\n');
            }
            pendingParts = null;
        };

        for (const message of flattened) {
            if (message.role === 'system' && !message.content) {
                continue;
            }

            if (isSquashableSystemMessage(message)) {
                if (lastMessage && isSquashableSystemMessage(lastMessage)) {
                    if (!pendingParts) {
                        pendingParts = [String(lastMessage.content)];
                    }
                    pendingParts.push(String(message.content));
                    lastMessage.tokens += message.getTokens();
                } else {
                    flushPending();
                    squashedMessages.push(message);
                    lastMessage = message;
                }
            } else {
                flushPending();
                squashedMessages.push(message);
                lastMessage = message;
            }
        }

        flushPending();
        this.messages.collection = squashedMessages;
    }

    getMessages(): MessageCollection {
        return this.messages;
    }

    setTokenBudget(context: number, response: number): void {
        this.log(`Prompt tokens: ${context}`);
        this.log(`Completion tokens: ${response}`);
        this.tokenBudget = context - response;
        this.log(`Token budget: ${this.tokenBudget}`);
    }

    add(collection: MessageCollection, position: number | null = null): this {
        this.validateMessageCollection(collection);
        this.checkTokenBudget(collection, collection.identifier);

        if (position !== null && position !== -1) {
            this.messages.collection[position] = collection;
        } else {
            this.messages.collection.push(collection);
        }

        this.decreaseTokenBudgetBy(collection.getTokens());
        this.log(`Added ${collection.identifier}. Remaining tokens: ${this.tokenBudget}`);
        return this;
    }

    insertAtStart(message: ChatMessageBase, identifier: string): void {
        this.insert(message, identifier, 'start');
    }

    insertAtEnd(message: ChatMessageBase, identifier: string): void {
        this.insert(message, identifier, 'end');
    }

    insert(message: ChatMessageBase, identifier: string, position: 'start' | 'end' | number = 'end'): void {
        this.validateMessage(message);
        this.checkTokenBudget(message, message.identifier);

        const index = this.findMessageIndex(identifier);
        const target = this.messages.collection[index];
        if (!(target instanceof MessageCollection)) {
            throw new Error(`Target collection ${identifier} is not a MessageCollection`);
        }

        if (message.content || message.tool_calls) {
            if (position === 'start') {
                target.collection.unshift(message);
            } else if (position === 'end') {
                target.collection.push(message);
            } else if (typeof position === 'number') {
                target.collection.splice(position, 0, message);
            }

            this.decreaseTokenBudgetBy(message.getTokens());
            this.log(`Inserted ${message.identifier} into ${identifier}. Remaining tokens: ${this.tokenBudget}`);
        }
    }

    removeLastFrom(identifier: string): void {
        const index = this.findMessageIndex(identifier);
        const target = this.messages.collection[index];
        if (!(target instanceof MessageCollection)) {
            throw new Error(`Target collection ${identifier} is not a MessageCollection`);
        }

        const message = target.collection.pop();
        if (!message) {
            this.log(`No message to remove from ${identifier}`);
            return;
        }

        this.increaseTokenBudgetBy(message.getTokens());
        this.log(`Removed ${message.identifier} from ${identifier}. Remaining tokens: ${this.tokenBudget}`);
    }

    canAfford(message: MessageCollectionItem): boolean {
        return this.tokenBudget - message.getTokens() >= 0;
    }

    canAffordAll(messages: MessageCollectionItem[]): boolean {
        const total = messages.reduce((sum, message) => sum + message.getTokens(), 0);
        return this.tokenBudget - total >= 0;
    }

    has(identifier: string): boolean {
        return this.messages.hasItemWithIdentifier(identifier);
    }

    getTotalTokenCount(): number {
        return this.messages.getTokens();
    }

    getChat(): ChatMessagePayload[] {
        const chat: ChatMessagePayload[] = [];
        for (const item of this.messages.collection) {
            if (item instanceof MessageCollection) {
                chat.push(...item.getChat());
            } else if (item instanceof ChatMessageBase) {
                const payload = item.toChatPayload();
                if (payload) {
                    chat.push(payload);
                } else {
                    this.log(`Skipping invalid or empty message in collection: ${JSON.stringify(item)}`);
                }
            } else {
                this.log(`Skipping invalid or empty message in collection: ${JSON.stringify(item)}`);
            }
        }
        return chat;
    }

    log(output: unknown): void {
        if (this.loggingEnabled) {
            console.log(`[ChatCompletion] ${String(output)}`);
        }
    }

    enableLogging(): void {
        this.loggingEnabled = true;
    }

    disableLogging(): void {
        this.loggingEnabled = false;
    }

    validateMessageCollection(collection: unknown): asserts collection is MessageCollection {
        if (!(collection instanceof MessageCollection)) {
            console.log(collection);
            throw new Error('Argument must be an instance of MessageCollection');
        }
    }

    validateMessage(message: unknown): asserts message is ChatMessageBase {
        if (!(message instanceof ChatMessageBase)) {
            console.log(message);
            throw new Error('Argument must be an instance of Message');
        }
    }

    checkTokenBudget(message: MessageCollectionItem, identifier: string): void {
        if (!this.canAfford(message)) {
            throw new TokenBudgetExceededError(identifier);
        }
    }

    reserveBudget(message: MessageCollectionItem | number): void {
        const tokens = typeof message === 'number' ? message : message.getTokens();
        this.decreaseTokenBudgetBy(tokens);
    }

    freeBudget(message: MessageCollectionItem): void {
        this.increaseTokenBudgetBy(message.getTokens());
    }

    increaseTokenBudgetBy(tokens: number): void {
        this.tokenBudget += tokens;
    }

    decreaseTokenBudgetBy(tokens: number): void {
        this.tokenBudget -= tokens;
    }

    findMessageIndex(identifier: string): number {
        const index = this.messages.collection.findIndex((item) => item?.identifier === identifier);
        if (index < 0) {
            throw new IdentifierNotFoundError(identifier);
        }
        return index;
    }

    setOverriddenPrompts(list: string[]): void {
        this.overriddenPrompts = list;
    }

    getOverriddenPrompts(): string[] {
        return this.overriddenPrompts ?? [];
    }
}

/**
 * Calculates OpenAI Vision tile-based token cost for an image of given dimensions and quality.
 */
export function calculateImageTokenCost(width: number, height: number, quality: string): number {
    if (quality === 'low') {
        return ChatMessageBase.tokensPerImage;
    }

    if (quality === 'auto' && width <= 512 && height <= 512) {
        return ChatMessageBase.tokensPerImage;
    }

    const scale = 2048 / Math.min(width, height);
    const scaledWidth = Math.round(width * scale);
    const scaledHeight = Math.round(height * scale);

    const finalScale = 768 / Math.min(scaledWidth, scaledHeight);
    const finalWidth = Math.round(scaledWidth * finalScale);
    const finalHeight = Math.round(scaledHeight * finalScale);

    const squares = Math.ceil(finalWidth / 512) * Math.ceil(finalHeight / 512);
    return squares * 170 + 85;
}
