import { useAppStore } from '../../stores/useAppStore.js';

export let tags: any[] = useAppStore.getState().tags;
export let tag_map: Record<string, string[]> = useAppStore.getState().tag_map;

useAppStore.subscribe((state) => {
    tags = state.tags;
    tag_map = state.tag_map;
});

export function getTagKeyForEntity(entity: any): string {
    if (typeof entity === 'string') return entity;
    if (entity && typeof entity === 'object') {
        return String(entity.avatar ?? entity.id ?? '');
    }
    return '';
}

export function getTagsList(entityKey: string, _options?: Record<string, any>): any[] {
    const ids = tag_map[entityKey] ?? [];
    return ids.map((id) => tags.find((t) => t.id === id)).filter(Boolean);
}

export function addTagToMap(entityKey: string, tagId: string): void {
    const current = tag_map[entityKey] ?? [];
    if (!current.includes(tagId)) {
        const nextMap = { ...tag_map, [entityKey]: [...current, tagId] };
        useAppStore.getState().patchState({ tag_map: nextMap });
    }
}

export function removeTagFromMap(entityKey: string, tagId: string): void {
    const current = tag_map[entityKey] ?? [];
    const nextMap = { ...tag_map, [entityKey]: current.filter((id) => id !== tagId) };
    useAppStore.getState().patchState({ tag_map: nextMap });
}
