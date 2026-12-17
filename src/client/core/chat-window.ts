import { hljs } from '../lib.js';

const SHOW_MORE_MESSAGES_ID = 'show_more_messages';
const SHOW_MORE_MESSAGES_LABEL = 'Show more messages';

const originalHighlightElement = hljs.highlightElement;

let trackedLastMessage: HTMLElement | null = null;
let sharedCodeObserver: IntersectionObserver | null = null;

function getActiveHljs(): typeof hljs {
    if (typeof window !== 'undefined') {
        const winHljs = (window as unknown as { hljs?: typeof hljs }).hljs;
        if (winHljs && typeof winHljs.highlightElement === 'function') {
            return winHljs;
        }
    }
    return hljs;
}

function isHighlightElementPatched(): boolean {
    if (hljs.highlightElement !== originalHighlightElement) {
        return true;
    }
    if (typeof window !== 'undefined') {
        const winHljs = (window as unknown as { hljs?: typeof hljs }).hljs;
        if (winHljs && winHljs.highlightElement !== originalHighlightElement) {
            return true;
        }
    }
    return false;
}

/**
 * Highlights a `<pre><code>` element immediately while preserving any direct `.code-copy`
 * button child so highlight.js does not wipe it out or warn about unescaped HTML.
 */
export function highlightCodeBlockNow(codeBlock: HTMLElement): void {
    if (codeBlock.dataset.highlighted === 'yes') {
        return;
    }

    let copyButton: Element | null = null;
    for (let i = codeBlock.children.length - 1; i >= 0; i--) {
        const child = codeBlock.children[i];
        if (child.classList.contains('code-copy')) {
            copyButton = child;
            child.remove();
            break;
        }
    }

    try {
        getActiveHljs().highlightElement(codeBlock);
    } finally {
        if (copyButton && copyButton.parentNode !== codeBlock) {
            codeBlock.appendChild(copyButton);
        }
    }
}

function getSharedCodeObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver !== 'function') {
        return null;
    }
    if (!sharedCodeObserver) {
        sharedCodeObserver = new IntersectionObserver(
            (entries, observer) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) {
                        continue;
                    }
                    const target = entry.target;
                    observer.unobserve(target);
                    if (target instanceof HTMLElement) {
                        highlightCodeBlockNow(target);
                    }
                }
            },
            {
                root: null,
                rootMargin: '300px',
            },
        );
    }
    return sharedCodeObserver;
}

/**
 * Schedules lazy syntax highlighting for a `<pre><code>` element when it approaches
 * the viewport (`rootMargin: '300px'`). Falls back to immediate highlighting when
 * `IntersectionObserver` is unavailable or `hljs.highlightElement` was patched.
 */
export function observeCodeBlockForHighlight(codeBlock: HTMLElement): void {
    if (codeBlock.dataset.highlighted === 'yes') {
        return;
    }

    if (isHighlightElementPatched()) {
        highlightCodeBlockNow(codeBlock);
        return;
    }

    const observer = getSharedCodeObserver();
    if (!observer) {
        highlightCodeBlockNow(codeBlock);
        return;
    }

    observer.observe(codeBlock);
}

/**
 * Stops observing any pending `<pre><code>` elements inside a removed or cleared container.
 */
export function unobserveCodeBlocks(container: Element | null | undefined): void {
    if (!sharedCodeObserver || !container) {
        return;
    }
    const blocks = container.querySelectorAll('pre code');
    for (let i = 0; i < blocks.length; i++) {
        sharedCodeObserver.unobserve(blocks[i]);
    }
}

/**
 * Updates the cached reference to the current `.mes.last_mes` element.
 */
export function resetTrackedLastMessage(element: HTMLElement | null = null): void {
    trackedLastMessage = element;
}

/**
 * Updates the `.last_mes` class on `#chat` in O(1) time without scanning every `.mes` node.
 */
export function updateLastMessageClass(chatContainer: HTMLElement | null): HTMLElement | null {
    if (!chatContainer) {
        trackedLastMessage = null;
        return null;
    }

    let newLast: HTMLElement | null = null;
    let cursor = chatContainer.lastElementChild;
    while (cursor) {
        if (cursor instanceof HTMLElement && cursor.classList.contains('mes')) {
            newLast = cursor;
            break;
        }
        cursor = cursor.previousElementSibling;
    }

    let removedPrevious = false;
    if (trackedLastMessage && trackedLastMessage !== newLast) {
        if (trackedLastMessage.classList.contains('last_mes')) {
            trackedLastMessage.classList.remove('last_mes');
            removedPrevious = true;
        }
    }

    const prevSibling = newLast?.previousElementSibling;
    if (prevSibling instanceof HTMLElement && prevSibling.classList.contains('last_mes')) {
        prevSibling.classList.remove('last_mes');
        removedPrevious = true;
    }

    // Fallback cleanup only when no tracked/adjacent previous `.last_mes` was found
    // (e.g. an external script mutated `.last_mes` directly).
    if (!removedPrevious && trackedLastMessage !== newLast) {
        const existing = chatContainer.querySelectorAll('.mes.last_mes');
        for (let i = 0; i < existing.length; i++) {
            if (existing[i] !== newLast) {
                existing[i].classList.remove('last_mes');
            }
        }
    }

    if (newLast) {
        newLast.classList.add('last_mes');
    }
    trackedLastMessage = newLast;
    return newLast;
}

/**
 * Enforces the rendered `#chat` DOM window limit by evicting oldest `.mes` elements above
 * `maxMessages` without touching the underlying `chat[]` array or remaining `mesid` attributes.
 * Ensures `#show_more_messages` is present at the top of `#chat` whenever older messages exist.
 *
 * @returns Number of evicted `.mes` DOM elements.
 */
export function ensureChatWindowLimit(
    chatContainer: HTMLElement | null = typeof document !== 'undefined' ? document.getElementById('chat') : null,
    maxMessages = 0,
    totalMessages?: number,
): number {
    if (!chatContainer || !Number.isFinite(maxMessages) || maxMessages <= 0) {
        return 0;
    }

    const limit = Math.floor(maxMessages);
    const mesNodes: HTMLElement[] = [];
    const children = chatContainer.children;
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child instanceof HTMLElement && child.classList.contains('mes')) {
            mesNodes.push(child);
        }
    }

    let evicted = 0;
    const excess = mesNodes.length - limit;
    if (excess > 0) {
        for (let i = 0; i < excess; i++) {
            const node = mesNodes[i];
            unobserveCodeBlocks(node);
            if (trackedLastMessage === node) {
                trackedLastMessage = null;
            }
            node.remove();
            evicted++;
        }
    }

    const firstRemaining = mesNodes[evicted];
    const rawMesId = firstRemaining?.getAttribute('mesid');
    const firstMesId = rawMesId !== null && rawMesId !== undefined && rawMesId !== '' ? Number(rawMesId) : NaN;
    const hasOlderMessages = Number.isFinite(firstMesId)
        ? firstMesId > 0
        : evicted > 0 || (typeof totalMessages === 'number' && totalMessages > mesNodes.length - evicted);

    if (hasOlderMessages && !chatContainer.querySelector(`#${SHOW_MORE_MESSAGES_ID}`)) {
        const showMoreButton = document.createElement('div');
        showMoreButton.id = SHOW_MORE_MESSAGES_ID;
        showMoreButton.textContent = SHOW_MORE_MESSAGES_LABEL;
        chatContainer.prepend(showMoreButton);
    }

    return evicted;
}
