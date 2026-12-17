import { getRequestHeaders, main_api } from '../../../script.js';
import { getContext, renderExtensionTemplateAsync } from '../../extensions.js';
import { SlashCommand } from '../../slash-commands/SlashCommand.js';
import { SlashCommandParser } from '../../slash-commands/SlashCommandParser.js';
import { getFriendlyTokenizerName, getTokenCountAsync, getTokenizerModel, tokenizers } from '../../tokenizers.js';
import { resetScrollHeight, debounce } from '../../utils.js';
import { debounce_timeout } from '../../constants.js';
import { POPUP_TYPE, callGenericPopup } from '../../popup.js';
import { t } from '../../i18n.js';

const TOKENIZER_ENCODE_URLS: Record<number, string> = {
    [tokenizers.GPT2]: '/api/tokenizers/gpt2/encode',
    [tokenizers.OPENAI]: '/api/tokenizers/openai/encode',
    [tokenizers.LLAMA]: '/api/tokenizers/llama/encode',
    [tokenizers.NERD]: '/api/tokenizers/nerdstash/encode',
    [tokenizers.NERD2]: '/api/tokenizers/nerdstash_v2/encode',
    [tokenizers.MISTRAL]: '/api/tokenizers/mistral/encode',
    [tokenizers.YI]: '/api/tokenizers/yi/encode',
    [tokenizers.CLAUDE]: '/api/tokenizers/claude/encode',
    [tokenizers.LLAMA3]: '/api/tokenizers/llama3/encode',
    [tokenizers.GEMMA]: '/api/tokenizers/gemma/encode',
    [tokenizers.JAMBA]: '/api/tokenizers/jamba/encode',
    [tokenizers.QWEN2]: '/api/tokenizers/qwen2/encode',
    [tokenizers.COMMAND_R]: '/api/tokenizers/command-r/encode',
    [tokenizers.COMMAND_A]: '/api/tokenizers/command-a/encode',
    [tokenizers.NEMO]: '/api/tokenizers/nemo/encode',
    [tokenizers.DEEPSEEK]: '/api/tokenizers/deepseek/encode',
};

/**
 * Encodes text to token IDs and decoded chunks asynchronously without blocking the main thread.
 * @param {number} tokenizerType Tokenizer ID
 * @param {string} text Text to encode
 * @param {AbortSignal} [signal] Optional abort signal to cancel stale requests
 * @returns {Promise<{ ids: number[]; chunks?: string[] }>} Token IDs and optional chunks
 */
async function getTextTokensAsync(tokenizerType: number, text: string, signal?: AbortSignal): Promise<{ ids: number[]; chunks?: string[] }> {
    let endpointUrl = TOKENIZER_ENCODE_URLS[tokenizerType];
    if (!endpointUrl) {
        return { ids: [] };
    }
    if (tokenizerType === tokenizers.OPENAI) {
        endpointUrl += `?model=${encodeURIComponent(getTokenizerModel())}`;
    }

    const response = await fetch(endpointUrl, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ text }),
        signal,
    });

    if (!response.ok) {
        throw new Error(`Tokenizer encode failed: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    return {
        ids: Array.isArray(data?.ids) ? data.ids : [],
        chunks: Array.isArray(data?.chunks) ? data.chunks : undefined,
    };
}

async function doTokenCounter() {
    const { tokenizerName, tokenizerId } = getFriendlyTokenizerName(main_api);
    const html = await renderExtensionTemplateAsync('token-counter', 'window', { tokenizerName });

    const dialog = $(html);
    let abortController: AbortController | null = null;
    let requestSeq = 0;

    const countDebounced = debounce(async () => {
        const seq = ++requestSeq;
        abortController?.abort();
        abortController = new AbortController();
        const { signal } = abortController;

        const text = String($('#token_counter_textarea').val() ?? '');
        const activeTokenizerId = main_api == 'openai' ? tokenizers.OPENAI : tokenizerId;

        let ids: number[] = [];
        let chunks: string[] | undefined;

        if (text.length > 0) {
            try {
                const encoded = await getTextTokensAsync(activeTokenizerId, text, signal);
                ids = encoded.ids;
                chunks = encoded.chunks;
            } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') {
                    return;
                }
                console.error('Error encoding tokens', err);
            }
        }

        if (seq !== requestSeq) {
            return;
        }

        if (Array.isArray(ids) && ids.length > 0) {
            $('#token_counter_ids').text(`[${ids.join(', ')}]`);
            $('#token_counter_result').text(ids.length);

            if (Array.isArray(chunks)) {
                drawChunks(chunks, ids);
            } else {
                $('#tokenized_chunks_display').text('—');
            }
        } else {
            const count = text.length > 0 ? await getTokenCountAsync(text) : 0;
            if (seq !== requestSeq) {
                return;
            }
            $('#token_counter_ids').text('—');
            $('#token_counter_result').text(count);
            $('#tokenized_chunks_display').text('—');
        }

        if (!CSS.supports('field-sizing', 'content')) {
            await resetScrollHeight($('#token_counter_textarea'));
            await resetScrollHeight($('#token_counter_ids'));
        }
    }, debounce_timeout.relaxed);
    dialog.find('#token_counter_textarea').on('input', () => countDebounced());

    await callGenericPopup(dialog, POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true });
    abortController?.abort();
}

/**
 * Draws the tokenized chunks in the UI
 * @param {string[]} chunks
 * @param {number[]} ids
 */
function drawChunks(chunks: string[], ids: number[]) {
    const pastelRainbow = [
        //main_text_color,
        //italics_text_color,
        //quote_text_color,
        '#FFB3BA',
        '#FFDFBA',
        '#FFFFBA',
        '#BFFFBF',
        '#BAE1FF',
        '#FFBAF3',
    ];
    const container = document.getElementById('tokenized_chunks_display');
    if (!container) {
        return;
    }

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < chunks.length; i++) {
        let chunk = chunks[i].replace(/[▁Ġ]/g, ' '); // This is a leading space in sentencepiece. More info: Lower one eighth block (U+2581)

        // If <0xHEX>, decode it
        if (/^<0x[0-9A-F]+>$/i.test(chunk)) {
            const code = parseInt(chunk.substring(3, chunk.length - 1), 16);
            chunk = String.fromCodePoint(code);
        }

        // If newline - insert a line break
        if (chunk === '\n') {
            fragment.appendChild(document.createElement('br'));
            continue;
        }

        const color = pastelRainbow[i % pastelRainbow.length];
        const code = document.createElement('code');
        code.style.backgroundColor = color;
        code.textContent = chunk;
        code.title = String(ids[i]);
        fragment.appendChild(code);
    }

    container.replaceChildren(fragment);
}

async function doCount() {
    // get all of the messages in the chat
    const context = getContext();
    const messages = context.chat.filter(x => x.mes && !x.is_system).map(x => x.mes);

    //concat all the messages into a single string
    const allMessages = messages.join(' ');

    console.debug('All messages:', allMessages);

    //toastr success with the token count of the chat
    const count = await getTokenCountAsync(allMessages);
    toastr.success(`Token count: ${count}`);
    return count;
}

export function init() {
    const buttonHtml = `
        <div id="token_counter" class="list-group-item flex-container flexGap5">
            <div class="fa-solid fa-1 extensionsMenuExtensionButton" /></div>` +
            t`Token Counter` +
        '</div>';
    $('#token_counter_wand_container').append(buttonHtml);
    $('#token_counter').on('click', doTokenCounter);
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'count',
        callback: async () => String(await doCount()),
        returns: 'number of tokens',
        helpString: 'Counts the number of tokens in the current chat.',
    }));
}
