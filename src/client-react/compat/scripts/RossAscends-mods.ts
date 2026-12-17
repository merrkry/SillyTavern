import Bowser from 'bowser';
import moment from 'moment';
import { useAppStore } from '../../stores/useAppStore.js';

let cachedUA: ReturnType<typeof Bowser.parse> | null = null;

export function getParsedUA(): ReturnType<typeof Bowser.parse> {
    if (!cachedUA) {
        const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Mozilla/5.0';
        cachedUA = Bowser.parse(ua);
    }
    return cachedUA;
}

export function isMobile(): boolean {
    if (typeof window === 'undefined') return false;
    const ua = getParsedUA();
    return ua.platform.type === 'mobile' || ua.platform.type === 'tablet' || window.innerWidth <= 768;
}

export function shouldSendOnEnter(): boolean {
    const opt = Number(useAppStore.getState().power_user?.send_on_enter ?? 1);
    if (opt === 0) return false;
    if (opt === 1) return !isMobile();
    return true;
}

export function humanizedDateTime(): string {
    return moment().format('YYYY-MM-DD @HH[h] mm[m] ss[s] SSS[ms]');
}

export function getMessageTimeStamp(): string {
    return moment().format('MMMM D, YYYY h:mma');
}

export function humanizeGenTime(start: number | Date, end: number | Date): string {
    const diffMs = Math.max(0, new Date(end).getTime() - new Date(start).getTime());
    return `${(diffMs / 1000).toFixed(1)}s`;
}

export function RA_CountCharTokens(): void {}
export function favsToHotswap(): void {}
export function dragElement(): void {}
export function initMovingUI(): void {}
export function autoFitSendTextAreaDebounced(): void {}
export function initRossMods(): void {}
