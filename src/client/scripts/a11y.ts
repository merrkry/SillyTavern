/**
 * Shared module between login and main app.
 * Be careful what you import!
 */

const buttonSelectors = [
    '.menu_button',
    '.right_menu_button',
    '.mes_button',
    '.drawer-icon',
    '.inline-drawer-icon',
    '.swipe_left',
    '.swipe_right',
    '.character_select',
    '.tags .tag',
    '.jg-menu .jg-button',
    '.bg_example .mobile-only-menu-toggle',
    '.paginationjs-pages li a',
    '#show_more_messages',
].join(', ');

const listSelectors = [
    '.options-content',
    '.list-group',
    '#rm_print_characters_block',
    '#rm_group_members',
    '#rm_group_add_members',
    '.tag_view_list_tags',
    '.secretKeyManagerList',
    '.recentChatList',
    '.dataMaidCategoryContent',
    '#userList',
    '.bg_list',
].join(', ');

const listItemSelectors = [
    '.options-content .list-group-item',
    '.list-group .list-group-item',
    '#rm_print_characters_block .entity_block',
    '#rm_group_members .group_member',
    '#rm_group_add_members .group_member',
    '.tag_view_list_tags .tag_view_item',
    '.secretKeyManagerList .secretKeyManagerItem',
    '.recentChatList .recentChat',
    '.dataMaidCategoryContent .dataMaidItem',
    '#userList .userSelect',
    '.bg_list .bg_example',
].join(', ');

const toolbarSelectors = '.jg-menu';
const tabListSelectors = '#bg_tabs .bg_tabs_list';
const tabItemSelectors = '#bg_tabs .bg_tabs_list .bg_tab_button';

const a11yRuleEntries: ReadonlyArray<readonly [selector: string, role: string]> = [
    [buttonSelectors, 'button'],
    [listSelectors, 'list'],
    [listItemSelectors, 'listitem'],
    [toolbarSelectors, 'toolbar'],
    [tabListSelectors, 'tablist'],
    [tabItemSelectors, 'tab'],
    ['#toast-container .toast', 'status'],
];

const anyA11ySelector = a11yRuleEntries.map(([selector]) => selector).join(', ');

function applyA11yRules(element: Element): void {
    try {
        const hasChildren = element.childElementCount > 0;
        const selfMatches = element.matches(anyA11ySelector);
        if (!selfMatches && !hasChildren) {
            return;
        }

        for (const [selector, role] of a11yRuleEntries) {
            if (selfMatches && element.matches(selector)) {
                element.setAttribute('role', role);
            }
            if (hasChildren) {
                for (const descendant of element.querySelectorAll(selector)) {
                    descendant.setAttribute('role', role);
                }
            }
        }
    } catch (error) {
        console.error('Error applying accessibility rules to element:', element, error);
    }
}

function setAccessibilityObserver(): void {
    applyA11yRules(document.body);

    const observer = new MutationObserver((mutationsList) => {
        const seen = new Set<Element>();
        for (const mutation of mutationsList) {
            if (mutation.type !== 'childList') {
                continue;
            }
            for (const addedNode of mutation.addedNodes) {
                if (addedNode instanceof Element && !seen.has(addedNode)) {
                    seen.add(addedNode);
                    applyA11yRules(addedNode);
                }
            }
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    });
}

export function initAccessibility(): void {
    setAccessibilityObserver();
}
