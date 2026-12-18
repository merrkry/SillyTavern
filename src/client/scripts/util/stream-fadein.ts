import { morphdom } from '../../lib.js';

export type SegmentGranularity = 'word' | 'grapheme' | 'sentence';

const segmenterCache = new Map<SegmentGranularity, Intl.Segmenter>();

function getSegmenter(granularity: SegmentGranularity): Intl.Segmenter {
    let segmenter = segmenterCache.get(granularity);
    if (!segmenter) {
        segmenter = new Intl.Segmenter('en-US', { granularity });
        segmenterCache.set(granularity, segmenter);
    }
    return segmenter;
}

/**
 * Check if the current browser supports native segmentation function.
 */
export function isSegmenterSupported(): boolean {
    return typeof Intl.Segmenter === 'function';
}

/**
 * Segment text in the given HTML content using Intl.Segmenter.
 */
export function segmentTextInElement(
    htmlElement: HTMLElement,
    htmlContent: string,
    granularity: SegmentGranularity = 'word',
): void {
    htmlElement.innerHTML = htmlContent;

    if (!isSegmenterSupported()) {
        return;
    }

    const segmenter = getSegmenter(granularity);
    const textNodes: Text[] = [];
    const walker = document.createTreeWalker(htmlElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const textNode = walker.currentNode as Text;

        if (textNode.parentElement?.closest('pre, code')) {
            continue;
        }

        if (/^\s*$/.test(textNode.data)) {
            continue;
        }

        textNodes.push(textNode);
    }

    for (const textNode of textNodes) {
        const fragment = document.createDocumentFragment();
        const segments = segmenter.segment(textNode.data);
        for (const segment of segments) {
            const span = document.createElement('span');
            span.textContent = segment.segment;
            span.className = 'text_segment';
            fragment.appendChild(span);
        }
        textNode.replaceWith(fragment);
    }
}

/**
 * Apply stream fade-in effect to the given message text element by morphing its content.
 */
export function applyStreamFadeIn(messageTextElement: HTMLElement, htmlContent: string): void {
    const targetElement = messageTextElement.cloneNode() as HTMLElement;
    segmentTextInElement(targetElement, htmlContent);
    morphdom(messageTextElement, targetElement);
}
