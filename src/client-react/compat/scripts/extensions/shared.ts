import { ConnectionManagerRequestService } from '../custom-request.js';

export function isWebLlmSupported(): boolean {
    return false;
}

export async function generateWebLlmChatPrompt(_messages?: unknown, _params?: unknown): Promise<string> {
    throw new Error('Local WebLLM inference is not supported in this cloud-only fork.');
}

export class ProfileSelectBuilder {
    build(): HTMLSelectElement {
        return document.createElement('select');
    }

    static build(): HTMLSelectElement {
        return document.createElement('select');
    }
}

export { ConnectionManagerRequestService };
