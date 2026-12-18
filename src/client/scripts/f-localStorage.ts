////////////////// LOCAL STORAGE HANDLING /////////////////////

/**
 * @deprecated THIS FUNCTION IS OBSOLETE. DO NOT USE
 */
export function SaveLocal(target: string, val: string): void {
    localStorage.setItem(target, val);
    console.debug(`SaveLocal -- ${target} : ${val}`);
}

/**
 * @deprecated THIS FUNCTION IS OBSOLETE. DO NOT USE
 */
export function LoadLocal(target: string): string | null {
    console.debug(`LoadLocal -- ${target}`);
    return localStorage.getItem(target);
}

/**
 * @deprecated THIS FUNCTION IS OBSOLETE. DO NOT USE
 */
export function LoadLocalBool(target: string): boolean {
    return localStorage.getItem(target) === 'true';
}

/**
 * @deprecated THIS FUNCTION IS OBSOLETE. DO NOT USE
 */
export function CheckLocal(): void {
    console.log('----------local storage---------');
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key !== null) {
            console.log(`${key} : ${localStorage.getItem(key)}`);
        }
    }
    console.log('------------------------------');
}

/**
 * @deprecated THIS FUNCTION IS OBSOLETE. DO NOT USE
 */
export function ClearLocal(): void {
    localStorage.clear();
    console.log('Removed All Local Storage');
}

/////////////////////////////////////////////////////////////////////////
