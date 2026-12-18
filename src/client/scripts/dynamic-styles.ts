interface WrapperCond {
    type: 'media' | 'supports' | 'container';
    conditionText: string;
}

interface HoverRuleEntry {
    baseSelector: string;
    rule: CSSStyleRule;
    wrappers: WrapperCond[];
}

const PLACEHOLDER = ':__PLACEHOLDER__';

let dynamicStyleSheet: CSSStyleSheet | null = null;
let dynamicExtensionStyleSheet: CSSStyleSheet | null = null;

function wrapperSignature(wrappers: readonly WrapperCond[]): string {
    return wrappers.map((w) => `${w.type}:${w.conditionText}`).join(';');
}

function getDynamicStyleSheet({ fromExtension = false } = {}): CSSStyleSheet | null {
    if (fromExtension) {
        if (!dynamicExtensionStyleSheet) {
            const styleSheetElement = document.createElement('style');
            styleSheetElement.setAttribute('id', 'dynamic-extension-styles');
            document.head.appendChild(styleSheetElement);
            dynamicExtensionStyleSheet = styleSheetElement.sheet;
        }
        return dynamicExtensionStyleSheet;
    }

    if (!dynamicStyleSheet) {
        const styleSheetElement = document.createElement('style');
        styleSheetElement.setAttribute('id', 'dynamic-styles');
        document.head.appendChild(styleSheetElement);
        dynamicStyleSheet = styleSheetElement.sheet;
    }
    return dynamicStyleSheet;
}

function applyDynamicFocusStyles(styleSheet: CSSStyleSheet | null, { fromExtension = false } = {}): void {
    if (!styleSheet) {
        return;
    }

    const hoverRules: HoverRuleEntry[] = [];
    const focusRules = new Set<string>();
    const containerRuleCtor = (window as unknown as { CSSContainerRule?: typeof CSSConditionRule }).CSSContainerRule;

    function processRules(rules: CSSRuleList, wrappers: WrapperCond[] = []): void {
        for (const rule of Array.from(rules)) {
            if (rule instanceof CSSImportRule) {
                const extra: WrapperCond[] = rule.media?.mediaText
                    ? [{ type: 'media', conditionText: rule.media.mediaText }]
                    : [];
                if (rule.styleSheet?.cssRules) {
                    processRules(rule.styleSheet.cssRules, [...wrappers, ...extra]);
                }
            } else if (rule instanceof CSSStyleRule) {
                const selectors = rule.selectorText.split(',').map((s) => s.trim());
                for (const selector of selectors) {
                    const isHover = selector.includes(':hover');
                    const isFocus = selector.includes(':focus');
                    if (isHover && isFocus) {
                        continue;
                    }
                    if (isHover) {
                        const baseSelector = selector.replace(/:hover/g, PLACEHOLDER).trim();
                        hoverRules.push({ baseSelector, rule, wrappers: [...wrappers] });
                    } else if (isFocus) {
                        const baseSelector = selector.replace(/:focus(-within|-visible)?/g, PLACEHOLDER).trim();
                        focusRules.add(`${baseSelector}|${wrapperSignature(wrappers)}`);
                    }
                }
            } else if (rule instanceof CSSMediaRule) {
                processRules(rule.cssRules, [...wrappers, { type: 'media', conditionText: rule.conditionText }]);
            } else if (rule instanceof CSSSupportsRule) {
                processRules(rule.cssRules, [...wrappers, { type: 'supports', conditionText: rule.conditionText }]);
            } else if (containerRuleCtor && rule instanceof containerRuleCtor) {
                processRules(rule.cssRules, [...wrappers, { type: 'container', conditionText: rule.conditionText }]);
            }
        }
    }

    processRules(styleSheet.cssRules, []);

    let targetStyleSheet: CSSStyleSheet | null = null;

    for (const { baseSelector, rule, wrappers } of hoverRules) {
        if (focusRules.has(`${baseSelector}|${wrapperSignature(wrappers)}`)) {
            continue;
        }

        const focusSelector = rule.selectorText.replace(/:hover/g, ':focus-visible');
        if (focusSelector.includes('::')) {
            continue;
        }

        targetStyleSheet ??= getDynamicStyleSheet({ fromExtension });
        if (!targetStyleSheet) {
            continue;
        }

        let focusRule = `${focusSelector} { ${rule.style.cssText} }`;
        if (wrappers.length > 0) {
            focusRule = wrappers.reduceRight((inner, w) => {
                if (w.type === 'media') {
                    return `@media ${w.conditionText} { ${inner} }`;
                }
                if (w.type === 'supports') {
                    return `@supports ${w.conditionText} { ${inner} }`;
                }
                return `@container ${w.conditionText} { ${inner} }`;
            }, focusRule);
        }

        try {
            targetStyleSheet.insertRule(focusRule, targetStyleSheet.cssRules.length);
        } catch (error) {
            console.warn('Failed to insert focus rule:', error);
        }
    }
}

const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
        if (mutation.type !== 'childList') {
            continue;
        }
        for (const node of mutation.addedNodes) {
            if (node instanceof HTMLLinkElement && node.tagName === 'LINK' && node.rel === 'stylesheet') {
                node.addEventListener('load', () => {
                    try {
                        applyDynamicFocusStyles(node.sheet);
                    } catch (error) {
                        console.warn('Failed to process new stylesheet:', error);
                    }
                });
            }
        }
    }
});

/**
 * Initializes dynamic focus styles derived from hover rules.
 */
export function initDynamicStyles(): void {
    observer.observe(document.head, {
        childList: true,
        subtree: true,
    });

    for (const sheet of Array.from(document.styleSheets)) {
        try {
            applyDynamicFocusStyles(sheet, {
                fromExtension: Boolean(sheet.href?.toLowerCase().includes('scripts/extensions')),
            });
        } catch (error) {
            console.warn('Failed to process stylesheet on initial load:', error);
        }
    }
}
