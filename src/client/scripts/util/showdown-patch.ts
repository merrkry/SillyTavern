interface ShowdownGlobals {
    gHtmlSpans: string[];
    converter: {
        _dispatch: (eventName: string, text: string, options: unknown, globals: ShowdownGlobals) => string;
    };
}

interface ShowdownLike {
    subParser: (name: string, fn: (text: string, options: unknown, globals: ShowdownGlobals) => string) => void;
}

const HASH_SPAN_REGEX = /¨C(\d+)C/;

/**
 * Patches showdown to unrestrictedly unhash HTML spans without deprecated `RegExp.$1`.
 */
export function addShowdownPatch(showdown: ShowdownLike): void {
    showdown.subParser('unhashHTMLSpans', (inputText, options, globals) => {
        let text = globals.converter._dispatch('unhashHTMLSpans.before', inputText, options, globals);

        for (let i = 0; i < globals.gHtmlSpans.length; ++i) {
            let repText = globals.gHtmlSpans[i] ?? '';
            let limit = 0;

            let match = HASH_SPAN_REGEX.exec(repText);
            while (match) {
                const numStr = match[1] ?? '';
                const replacement = globals.gHtmlSpans[Number(numStr)] ?? '';
                repText = repText.replace(`¨C${numStr}C`, replacement);
                if (limit === 10000) {
                    console.error('maximum nesting of 10000 spans reached!!!');
                    break;
                }
                ++limit;
                match = HASH_SPAN_REGEX.exec(repText);
            }
            text = text.replace(`¨C${i}C`, repText);
        }

        text = globals.converter._dispatch('unhashHTMLSpans.after', text, options, globals);
        return text;
    });
}
