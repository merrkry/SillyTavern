function removeHighlighting(): void {
    for (const el of document.querySelectorAll('.highlighted')) {
        el.classList.remove('highlighted');
    }
}

function highlightMatchingElements(root: HTMLElement, needleLower: string): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const textNode = walker.currentNode as Text;
        const value = textNode.nodeValue;
        if (!value || value.trim() === '') {
            continue;
        }
        const parentElement = textNode.parentElement;
        if (!parentElement || parentElement.closest('h3, h4')) {
            continue;
        }
        if (value.toLowerCase().includes(needleLower)) {
            parentElement.classList.add('highlighted');
        }
    }
}

function searchSettings(): void {
    removeHighlighting();
    const searchInput = document.getElementById('settingsSearch') as HTMLInputElement | null;
    const searchString = String(searchInput?.value ?? '').trim();
    const container = document.getElementById('user-settings-block-content');
    if (searchString !== '' && container) {
        highlightMatchingElements(container, searchString.toLowerCase());
    }
}

export function initSettingsSearch(): void {
    $('#settingsSearch').on('input change', searchSettings);
}
