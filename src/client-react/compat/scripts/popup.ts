import DOMPurify from 'dompurify';
import { create } from 'zustand';

export const POPUP_TYPE = {
    TEXT: 1,
    CONFIRM: 2,
    INPUT: 3,
    DISPLAY: 4,
    CROP: 5,
} as const;

export const POPUP_RESULT = {
    AFFIRMATIVE: 1,
    NEGATIVE: 0,
    CANCELLED: null,
    CUSTOM1: 1001,
    CUSTOM2: 1002,
    CUSTOM3: 1003,
    CUSTOM4: 1004,
    CUSTOM5: 1005,
    CUSTOM6: 1006,
    CUSTOM7: 1007,
    CUSTOM8: 1008,
    CUSTOM9: 1009,
} as const;

export interface CustomPopupButton {
    text: string;
    tooltip?: string;
    result?: number | null;
    classes?: string | string[];
    icon?: string;
    action?: () => void;
    appendAtEnd?: boolean;
}

export interface CustomPopupInput {
    id: string;
    label: string;
    tooltip?: string;
    defaultState?: boolean | string;
    type?: 'checkbox' | 'text' | 'textarea' | 'number';
    rows?: number;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    autoFocus?: boolean;
}

export interface PopupOptions {
    okButton?: string | boolean | null;
    cancelButton?: string | boolean | null;
    rows?: number;
    placeholder?: string | null;
    tooltip?: string | null;
    wide?: boolean;
    wider?: boolean;
    large?: boolean;
    transparent?: boolean;
    allowHorizontalScrolling?: boolean;
    allowVerticalScrolling?: boolean;
    leftAlign?: boolean;
    animation?: 'slow' | 'fast' | 'none';
    defaultResult?: number | null;
    customButtons?: Array<CustomPopupButton | string> | null;
    customInputs?: CustomPopupInput[] | null;
    allowEscapeClose?: boolean;
    onClosing?: (popup: Popup) => Promise<boolean | undefined> | boolean | undefined;
    onClose?: (popup: Popup) => Promise<void> | void;
    onOpen?: (popup: Popup) => Promise<void> | void;
    cropAspect?: number | null;
    cropImage?: string | null;
}

export interface QueuedPopupEntry {
    id: string;
    popup: Popup;
    resolve: (result: any) => void;
}

interface PopupQueueState {
    hostMounted: boolean;
    queue: QueuedPopupEntry[];
    setHostMounted: (mounted: boolean) => void;
    enqueue: (entry: QueuedPopupEntry) => void;
    remove: (id: string) => void;
}

export const usePopupStore = create<PopupQueueState>((set) => ({
    hostMounted: false,
    queue: [],
    setHostMounted: (mounted) => set({ hostMounted: mounted }),
    enqueue: (entry) => set((s) => ({ queue: [...s.queue, entry] })),
    remove: (id) => set((s) => ({ queue: s.queue.filter((q) => q.id !== id) })),
}));

export const PopupUtils = {
    BuildTextWithHeader(header?: string | null, text?: string | null): string {
        const safeHeader = header ? `<h3>${DOMPurify.sanitize(String(header))}</h3>` : '';
        const safeText = text ? `<div>${DOMPurify.sanitize(String(text))}</div>` : '';
        return `${safeHeader}${safeText}`;
    },
};

function renderNativeDialogFallback(popup: Popup): Promise<any> {
    if (typeof document === 'undefined') {
        return Promise.resolve(popup.type === POPUP_TYPE.INPUT ? '' : POPUP_RESULT.AFFIRMATIVE);
    }

    return new Promise((resolve) => {
        const dialog = document.createElement('dialog');
        dialog.className = 'popup popup--st-compat';
        dialog.style.cssText = [
            'background:#1a1b23',
            'color:#e8e6e3',
            'border:1px solid rgba(255,255,255,0.16)',
            'border-radius:12px',
            'padding:20px',
            'max-width:' +
                (popup.options.large ? '90vw' : popup.options.wide || popup.options.wider ? '720px' : '480px'),
            'width:90%',
            'max-height:85vh',
            'overflow:auto',
            'box-shadow:0 20px 60px rgba(0,0,0,0.65)',
        ].join(';');

        const contentContainer = document.createElement('div');
        contentContainer.className = 'popup-content';
        contentContainer.style.marginBottom = '16px';

        if (typeof popup.content === 'string') {
            contentContainer.innerHTML = DOMPurify.sanitize(popup.content);
        } else if (popup.content instanceof HTMLElement || popup.content instanceof DocumentFragment) {
            contentContainer.appendChild(popup.content);
        } else if (
            popup.content &&
            typeof popup.content === 'object' &&
            typeof (popup.content as any).get === 'function'
        ) {
            // jQuery element support
            const rawEl = (popup.content as any).get(0);
            if (rawEl instanceof Node) contentContainer.appendChild(rawEl);
        }
        dialog.appendChild(contentContainer);

        let mainInput: HTMLInputElement | HTMLTextAreaElement | null = null;
        if (popup.type === POPUP_TYPE.INPUT) {
            const rows = Number(popup.options.rows ?? 1);
            mainInput = rows > 1 ? document.createElement('textarea') : document.createElement('input');
            if (mainInput instanceof HTMLTextAreaElement) {
                mainInput.rows = rows;
            } else {
                mainInput.type = 'text';
            }
            mainInput.className = 'text_pole';
            mainInput.style.cssText = 'width:100%;box-sizing:border-box;margin-bottom:12px;';
            mainInput.value = popup.value !== null && popup.value !== undefined ? String(popup.value) : '';
            if (popup.options.placeholder) mainInput.placeholder = popup.options.placeholder;
            dialog.appendChild(mainInput);
        }

        const customInputEls = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
        if (Array.isArray(popup.options.customInputs) && popup.options.customInputs.length > 0) {
            const inputsWrap = document.createElement('div');
            inputsWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-bottom:14px;';
            for (const ci of popup.options.customInputs) {
                const label = document.createElement('label');
                label.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:14px;';
                const inputEl =
                    ci.type === 'textarea' ? document.createElement('textarea') : document.createElement('input');
                inputEl.id = ci.id;
                if (inputEl instanceof HTMLInputElement) {
                    inputEl.type = ci.type || 'checkbox';
                    if (inputEl.type === 'checkbox') {
                        inputEl.checked = Boolean(ci.defaultState);
                    } else {
                        inputEl.value = ci.defaultState !== undefined ? String(ci.defaultState) : '';
                        inputEl.className = 'text_pole';
                    }
                } else {
                    inputEl.value = ci.defaultState !== undefined ? String(ci.defaultState) : '';
                    inputEl.rows = ci.rows || 3;
                    inputEl.className = 'text_pole';
                }
                if (ci.disabled) inputEl.disabled = true;
                label.appendChild(inputEl);
                const span = document.createElement('span');
                span.textContent = ci.label;
                label.appendChild(span);
                inputsWrap.appendChild(label);
                customInputEls.set(ci.id, inputEl);
            }
            dialog.appendChild(inputsWrap);
        }

        const buttonsBar = document.createElement('div');
        buttonsBar.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;';

        let finished = false;
        const complete = async (result: number | null) => {
            if (finished) return;
            for (const [id, el] of customInputEls.entries()) {
                popup.inputResults.set(
                    id,
                    el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value,
                );
            }
            if (mainInput) {
                popup.value = mainInput.value;
            }
            popup.result = result;
            if (popup.options.onClosing) {
                const allow = await popup.options.onClosing(popup);
                if (allow === false) return;
            }
            finished = true;
            if (popup.options.onClose) {
                await popup.options.onClose(popup);
            }
            if (dialog.open) dialog.close();
            dialog.remove();
            Popup.util.popups = Popup.util.popups.filter((p) => p !== popup);
            if (popup.type === POPUP_TYPE.INPUT) {
                resolve(result === POPUP_RESULT.AFFIRMATIVE ? (popup.value ?? '') : false);
            } else {
                resolve(result);
            }
        };

        popup.completeFn = complete;

        // Custom buttons
        if (Array.isArray(popup.options.customButtons)) {
            popup.options.customButtons.forEach((btnDef, idx) => {
                const def: CustomPopupButton = typeof btnDef === 'string' ? { text: btnDef, result: idx + 2 } : btnDef;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'menu_button';
                btn.textContent = def.text;
                btn.addEventListener('click', () => {
                    def.action?.();
                    if (def.result !== undefined) {
                        void complete(def.result);
                    }
                });
                buttonsBar.appendChild(btn);
            });
        }

        const showCancel =
            popup.options.cancelButton === true ||
            typeof popup.options.cancelButton === 'string' ||
            (popup.options.cancelButton !== false &&
                (popup.type === POPUP_TYPE.CONFIRM || popup.type === POPUP_TYPE.INPUT));

        if (showCancel) {
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'menu_button';
            cancelBtn.textContent =
                typeof popup.options.cancelButton === 'string' ? popup.options.cancelButton : 'Cancel';
            cancelBtn.addEventListener('click', () => void complete(POPUP_RESULT.NEGATIVE));
            buttonsBar.appendChild(cancelBtn);
        }

        const showOk = popup.options.okButton !== false && popup.type !== POPUP_TYPE.DISPLAY;

        if (showOk) {
            const okBtn = document.createElement('button');
            okBtn.type = 'button';
            okBtn.className = 'menu_button';
            okBtn.style.background = 'rgba(99,102,241,0.35)';
            okBtn.textContent = typeof popup.options.okButton === 'string' ? popup.options.okButton : 'OK';
            okBtn.addEventListener('click', () => void complete(POPUP_RESULT.AFFIRMATIVE));
            buttonsBar.appendChild(okBtn);
        }

        if (popup.type === POPUP_TYPE.DISPLAY) {
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'menu_button';
            closeBtn.textContent = 'Close';
            closeBtn.addEventListener('click', () => void complete(POPUP_RESULT.CANCELLED));
            buttonsBar.appendChild(closeBtn);
        }

        dialog.appendChild(buttonsBar);
        dialog.addEventListener('cancel', (ev) => {
            ev.preventDefault();
            if (popup.options.allowEscapeClose !== false) {
                void complete(POPUP_RESULT.CANCELLED);
            }
        });

        popup.dlg = dialog;
        document.body.appendChild(dialog);
        if (typeof dialog.showModal === 'function') {
            dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        if (mainInput) mainInput.focus();
        void popup.options.onOpen?.(popup);
    });
}

const showPopupHelper = {
    input: async (
        header?: string | null,
        text?: string | null,
        defaultValue = '',
        popupOptions: PopupOptions = {},
    ): Promise<string | null> => {
        const content = PopupUtils.BuildTextWithHeader(header, text);
        const popup = new Popup(content, POPUP_TYPE.INPUT, defaultValue, popupOptions);
        const value = await popup.show();
        if (value === '') return '';
        return value ? String(value) : null;
    },
    confirm: async (
        header?: string | null,
        text?: string | null,
        popupOptions: PopupOptions = {},
    ): Promise<number | null> => {
        const content = PopupUtils.BuildTextWithHeader(header, text);
        const popup = new Popup(content, POPUP_TYPE.CONFIRM, null, popupOptions);
        return await popup.show();
    },
    text: async (
        header?: string | null,
        text?: string | null,
        popupOptions: PopupOptions = {},
    ): Promise<number | null> => {
        const content = PopupUtils.BuildTextWithHeader(header, text);
        const popup = new Popup(content, POPUP_TYPE.TEXT, null, popupOptions);
        return await popup.show();
    },
};

export class Popup {
    static show = showPopupHelper;
    static util = {
        popups: [] as Popup[],
        get last(): Popup | undefined {
            return Popup.util.popups[Popup.util.popups.length - 1];
        },
    };

    readonly type: number;
    content: any;
    value: any;
    options: PopupOptions;
    result: number | null = POPUP_RESULT.CANCELLED;
    inputResults = new Map<string, any>();
    dlg: HTMLDialogElement | null = null;
    completeFn: ((result: number | null) => Promise<void>) | null = null;

    constructor(content: any, type: number = POPUP_TYPE.TEXT, inputValue: any = '', options: PopupOptions = {}) {
        this.content = content;
        this.type = type;
        this.value = inputValue;
        this.options = options || {};
    }

    async show(): Promise<any> {
        Popup.util.popups.push(this);
        const store = usePopupStore.getState();
        if (store.hostMounted) {
            return await new Promise((resolve) => {
                const id = `popup_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                store.enqueue({
                    id,
                    popup: this,
                    resolve: (res) => {
                        Popup.util.popups = Popup.util.popups.filter((p) => p !== this);
                        store.remove(id);
                        resolve(res);
                    },
                });
            });
        }
        return await renderNativeDialogFallback(this);
    }

    async complete(result: number | null): Promise<void> {
        if (this.completeFn) {
            await this.completeFn(result);
        } else {
            this.result = result;
        }
    }

    async completeAffirmative(): Promise<void> {
        await this.complete(POPUP_RESULT.AFFIRMATIVE);
    }

    async completeNegative(): Promise<void> {
        await this.complete(POPUP_RESULT.NEGATIVE);
    }

    async completeCancelled(): Promise<void> {
        await this.complete(POPUP_RESULT.CANCELLED);
    }
}

export async function callGenericPopup(
    content: any,
    type: number = POPUP_TYPE.TEXT,
    inputValue: any = '',
    popupOptions: PopupOptions = {},
): Promise<any> {
    const popup = new Popup(content, type, inputValue, popupOptions);
    return await popup.show();
}

export function getTopmostModalLayer(): HTMLElement {
    return (Popup.util.last?.dlg as HTMLElement) || (typeof document !== 'undefined' ? document.body : (null as any));
}

export function fixToastrForDialogs(): void {}
