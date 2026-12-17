import DOMPurify from 'dompurify';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    type CustomPopupButton,
    POPUP_RESULT,
    POPUP_TYPE,
    type QueuedPopupEntry,
    usePopupStore,
} from '../compat/scripts/popup.js';

function PopupDialogItem({ entry, isTopmost }: { entry: QueuedPopupEntry; isTopmost: boolean }) {
    const { popup, resolve } = entry;
    const contentRef = useRef<HTMLDivElement | null>(null);
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const mainInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const finishedRef = useRef(false);

    const [inputVal, setInputVal] = useState<string>(() =>
        popup.value !== null && popup.value !== undefined ? String(popup.value) : '',
    );

    const [customValues, setCustomValues] = useState<Record<string, boolean | string>>(() => {
        const init: Record<string, boolean | string> = {};
        if (Array.isArray(popup.options.customInputs)) {
            for (const ci of popup.options.customInputs) {
                const type = ci.type || 'checkbox';
                init[ci.id] =
                    type === 'checkbox'
                        ? Boolean(ci.defaultState)
                        : ci.defaultState !== undefined
                          ? String(ci.defaultState)
                          : '';
            }
        }
        return init;
    });

    const inputValRef = useRef(inputVal);
    inputValRef.current = inputVal;
    const customValuesRef = useRef(customValues);
    customValuesRef.current = customValues;

    const complete = useCallback(
        async (result: number | null) => {
            if (finishedRef.current) return;

            for (const [id, val] of Object.entries(customValuesRef.current)) {
                popup.inputResults.set(id, val);
            }
            if (popup.type === POPUP_TYPE.INPUT) {
                popup.value = inputValRef.current;
            }
            popup.result = result;

            if (popup.options.onClosing) {
                const allow = await popup.options.onClosing(popup);
                if (allow === false) return;
            }

            finishedRef.current = true;
            if (popup.options.onClose) {
                await popup.options.onClose(popup);
            }

            if (popup.type === POPUP_TYPE.INPUT) {
                resolve(result === POPUP_RESULT.AFFIRMATIVE ? (popup.value ?? '') : false);
            } else {
                resolve(result);
            }
        },
        [popup, resolve],
    );

    useEffect(() => {
        popup.completeFn = complete;
        popup.dlg = dialogRef.current;
        mainInputRef.current?.focus();
        void popup.options.onOpen?.(popup);
        return () => {
            if (popup.completeFn === complete) {
                popup.completeFn = null;
            }
            if (popup.dlg === dialogRef.current) {
                popup.dlg = null;
            }
        };
    }, [popup, complete]);

    // Mount string, DOM node, or jQuery content into `.popup-content`
    useEffect(() => {
        const el = contentRef.current;
        if (!el) return;
        el.innerHTML = '';
        const content = popup.content;
        if (typeof content === 'string') {
            el.innerHTML = String(
                DOMPurify.sanitize(content, {
                    ADD_TAGS: ['details', 'summary', 'style'],
                    ADD_ATTR: ['target', 'rel', 'open', 'class', 'style', 'id', 'for', 'type', 'value', 'checked'],
                }),
            );
        } else if (content instanceof HTMLElement || content instanceof DocumentFragment) {
            el.appendChild(content);
        } else if (content && typeof content === 'object' && typeof content.get === 'function') {
            const rawNode = content.get(0);
            if (rawNode instanceof Node) {
                el.appendChild(rawNode);
            }
        }
    }, [popup]);

    useEffect(() => {
        if (!isTopmost) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && popup.options.allowEscapeClose !== false) {
                e.preventDefault();
                void complete(POPUP_RESULT.CANCELLED);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isTopmost, popup.options.allowEscapeClose, complete]);

    const showCancel =
        popup.options.cancelButton === true ||
        typeof popup.options.cancelButton === 'string' ||
        (popup.options.cancelButton !== false &&
            (popup.type === POPUP_TYPE.CONFIRM || popup.type === POPUP_TYPE.INPUT));

    const showOk = popup.options.okButton !== false && popup.type !== POPUP_TYPE.DISPLAY;

    const widthClass = popup.options.large
        ? 'max-w-4xl w-[92vw]'
        : popup.options.wider
          ? 'max-w-2xl w-[90vw]'
          : popup.options.wide
            ? 'max-w-xl w-[90vw]'
            : 'max-w-md w-[90vw]';

    const rows = Number(popup.options.rows ?? 1);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <button
                type="button"
                tabIndex={-1}
                aria-label="Dismiss dialog"
                onClick={() => {
                    if (popup.options.allowEscapeClose !== false) {
                        void complete(POPUP_RESULT.CANCELLED);
                    }
                }}
                className="fixed inset-0 bg-black/65 backdrop-blur-xs border-0 p-0 cursor-default"
            />
            <dialog
                ref={dialogRef}
                open
                className={`popup relative z-10 m-0 ${widthClass} max-h-[85vh] flex flex-col rounded-2xl border border-white/12 bg-[#1a1b23] text-[#e8e6e3] shadow-2xl overflow-hidden`}
            >
                <button
                    type="button"
                    aria-label="Close popup"
                    onClick={() => void complete(POPUP_RESULT.CANCELLED)}
                    className="absolute right-3 top-3 rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                >
                    <X className="w-4 h-4" />
                </button>

                <div className={`p-5 overflow-y-auto space-y-4 ${popup.options.leftAlign ? 'text-left' : ''}`}>
                    <div
                        ref={contentRef}
                        className="popup-content text-sm leading-relaxed pr-6 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-zinc-100 [&_h3]:mb-2 [&_div]:text-zinc-300"
                    />

                    {popup.type === POPUP_TYPE.INPUT && (
                        <div>
                            {rows > 1 ? (
                                <textarea
                                    ref={(el) => {
                                        mainInputRef.current = el;
                                    }}
                                    rows={rows}
                                    value={inputVal}
                                    placeholder={popup.options.placeholder ?? ''}
                                    onChange={(e) => setInputVal(e.target.value)}
                                    className="w-full rounded-lg border border-white/12 bg-[#111218] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                                />
                            ) : (
                                <input
                                    ref={(el) => {
                                        mainInputRef.current = el;
                                    }}
                                    type="text"
                                    value={inputVal}
                                    placeholder={popup.options.placeholder ?? ''}
                                    onChange={(e) => setInputVal(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            void complete(POPUP_RESULT.AFFIRMATIVE);
                                        }
                                    }}
                                    className="w-full rounded-lg border border-white/12 bg-[#111218] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                                />
                            )}
                        </div>
                    )}

                    {Array.isArray(popup.options.customInputs) && popup.options.customInputs.length > 0 && (
                        <div className="space-y-2.5">
                            {popup.options.customInputs.map((ci) => {
                                const inputType = ci.type || 'checkbox';
                                const val = customValues[ci.id];
                                if (inputType === 'checkbox') {
                                    return (
                                        <label
                                            key={ci.id}
                                            title={ci.tooltip}
                                            className="flex items-center gap-2.5 text-sm text-zinc-200 cursor-pointer"
                                        >
                                            <input
                                                id={ci.id}
                                                type="checkbox"
                                                disabled={ci.disabled}
                                                checked={Boolean(val)}
                                                onChange={(e) =>
                                                    setCustomValues((prev) => ({
                                                        ...prev,
                                                        [ci.id]: e.target.checked,
                                                    }))
                                                }
                                                className="h-4 w-4 rounded accent-indigo-500"
                                            />
                                            <span>{ci.label}</span>
                                        </label>
                                    );
                                }
                                if (inputType === 'textarea') {
                                    return (
                                        <label key={ci.id} title={ci.tooltip} className="block space-y-1">
                                            <span className="text-xs text-zinc-300">{ci.label}</span>
                                            <textarea
                                                id={ci.id}
                                                rows={ci.rows || 3}
                                                disabled={ci.disabled}
                                                value={String(val ?? '')}
                                                onChange={(e) =>
                                                    setCustomValues((prev) => ({
                                                        ...prev,
                                                        [ci.id]: e.target.value,
                                                    }))
                                                }
                                                className="w-full rounded-lg border border-white/12 bg-[#111218] px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
                                            />
                                        </label>
                                    );
                                }
                                return (
                                    <label key={ci.id} title={ci.tooltip} className="block space-y-1">
                                        <span className="text-xs text-zinc-300">{ci.label}</span>
                                        <input
                                            id={ci.id}
                                            type={inputType}
                                            min={ci.min}
                                            max={ci.max}
                                            step={ci.step}
                                            disabled={ci.disabled}
                                            value={String(val ?? '')}
                                            onChange={(e) =>
                                                setCustomValues((prev) => ({
                                                    ...prev,
                                                    [ci.id]: e.target.value,
                                                }))
                                            }
                                            className="w-full rounded-lg border border-white/12 bg-[#111218] px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
                                        />
                                    </label>
                                );
                            })}
                        </div>
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/8 bg-[#15161d] px-5 py-3">
                    {Array.isArray(popup.options.customButtons) &&
                        popup.options.customButtons.map((btnDef, idx) => {
                            const def: CustomPopupButton =
                                typeof btnDef === 'string' ? { text: btnDef, result: idx + 2 } : btnDef;
                            return (
                                <button
                                    key={`${def.text}_${String(def.result ?? 'custom')}`}
                                    type="button"
                                    title={def.tooltip}
                                    onClick={() => {
                                        def.action?.();
                                        if (def.result !== undefined) {
                                            void complete(def.result);
                                        }
                                    }}
                                    className="rounded-lg border border-white/12 bg-white/6 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/12 transition-colors"
                                >
                                    {def.text}
                                </button>
                            );
                        })}

                    {showCancel && (
                        <button
                            type="button"
                            onClick={() => void complete(POPUP_RESULT.NEGATIVE)}
                            className="rounded-lg border border-white/12 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/10 transition-colors"
                        >
                            {typeof popup.options.cancelButton === 'string' ? popup.options.cancelButton : 'Cancel'}
                        </button>
                    )}

                    {showOk && (
                        <button
                            type="button"
                            onClick={() => void complete(POPUP_RESULT.AFFIRMATIVE)}
                            className="rounded-lg bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-400 transition-colors"
                        >
                            {typeof popup.options.okButton === 'string' ? popup.options.okButton : 'OK'}
                        </button>
                    )}

                    {popup.type === POPUP_TYPE.DISPLAY && (
                        <button
                            type="button"
                            onClick={() => void complete(POPUP_RESULT.CANCELLED)}
                            className="rounded-lg border border-white/12 bg-white/8 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/15 transition-colors"
                        >
                            Close
                        </button>
                    )}
                </div>
            </dialog>
        </div>
    );
}

export function PopupHost() {
    const queue = usePopupStore((s) => s.queue);

    useEffect(() => {
        usePopupStore.getState().setHostMounted(true);
        return () => {
            usePopupStore.getState().setHostMounted(false);
        };
    }, []);

    if (queue.length === 0) {
        return null;
    }

    return (
        <>
            {queue.map((entry, idx) => (
                <PopupDialogItem key={entry.id} entry={entry} isTopmost={idx === queue.length - 1} />
            ))}
        </>
    );
}
