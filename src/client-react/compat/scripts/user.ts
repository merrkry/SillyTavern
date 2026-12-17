import type { UserProfile } from '../../../shared/types.js';
import { useAppStore } from '../../stores/useAppStore.js';

export let currentUser: UserProfile | null = useAppStore.getState().currentUser;
export const accountsEnabled = false;

useAppStore.subscribe((state) => {
    currentUser = state.currentUser;
});

export function setUserControls(): void {
    // React renders user controls directly.
}

export function isAdmin(): boolean {
    return Boolean(currentUser?.admin);
}

export function getCurrentUserHandle(): string {
    return currentUser?.handle || 'default-user';
}
