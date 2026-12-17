import type { ReactNode } from 'react';

export function notifyToast(level: 'info' | 'success' | 'warning' | 'error', message: string, title?: string): void {
    const toast = typeof window !== 'undefined' ? window.toastr : undefined;
    if (toast && typeof toast[level] === 'function') {
        toast[level](message, title);
    } else if (level === 'error') {
        console.error(title ? `[${title}]` : '[Error]', message);
    } else {
        console.info(title ? `[${title}]` : `[${level}]`, message);
    }
}

export function triggerFileDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SectionCard({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
    return (
        <section className="rounded-xl border border-white/8 bg-[#1d1e27]/80 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{title}</h3>
                {actions}
            </div>
            {children}
        </section>
    );
}

export function ToggleRow({
    label,
    description,
    checked,
    onChange,
}: {
    label: string;
    description?: string;
    checked: boolean;
    onChange: (next: boolean) => void;
}) {
    return (
        <label className="flex items-center justify-between gap-3 cursor-pointer select-none py-0.5">
            <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200">{label}</div>
                {description && <div className="text-[11px] text-zinc-400 leading-snug">{description}</div>}
            </div>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                onClick={() => onChange(!checked)}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    checked ? 'bg-indigo-500' : 'bg-zinc-700'
                }`}
            >
                <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        checked ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                />
            </button>
        </label>
    );
}

export function SliderField({
    label,
    value,
    min,
    max,
    step,
    onChange,
    suffix,
}: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    onChange: (value: number) => void;
    suffix?: string;
}) {
    const safeVal = Number.isFinite(value) ? value : min;
    return (
        <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-300">{label}</span>
                <div className="flex items-center gap-1">
                    <input
                        type="number"
                        value={safeVal}
                        min={min}
                        max={max}
                        step={step}
                        onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) onChange(n);
                        }}
                        className="w-20 rounded-md border border-white/10 bg-[#12131a] px-2 py-0.5 text-right text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                    />
                    {suffix && <span className="text-[11px] text-zinc-500">{suffix}</span>}
                </div>
            </div>
            <input
                type="range"
                value={Math.min(max, Math.max(min, safeVal))}
                min={min}
                max={max}
                step={step}
                onChange={(e) => onChange(Number(e.target.value))}
                className="w-full h-1.5 accent-indigo-500 cursor-pointer bg-zinc-800 rounded-lg"
            />
        </div>
    );
}
