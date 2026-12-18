import { useEffect, useMemo, useRef } from 'react';
import { CHAT_COMPLETION_SOURCES } from '../../shared/constants.js';
import { useAppStore } from '../stores/useAppStore.js';

const ALL_SOURCES = Object.values(CHAT_COMPLETION_SOURCES);

/**
 * Hidden DOM mirror providing stable legacy SillyTavern element IDs inspected by
 * third-party extensions such as JS-Slash-Runner, without conflicting with React inputs.
 */
export function CompatDomBridge() {
    const worldNames = useAppStore((s) => s.world_names);
    const selectedWorldInfo = useAppStore((s) => s.selected_world_info);
    const oai = useAppStore((s) => s.oai_settings);
    const presetNames = useAppStore((s) => s.openai_setting_names);
    const characters = useAppStore((s) => s.characters);
    const thisChid = useAppStore((s) => s.this_chid);
    const chatMetadata = useAppStore((s) => s.chat_metadata);
    const name1 = useAppStore((s) => s.name1);

    const activeChar = thisChid !== undefined ? characters[thisChid] : undefined;
    const worldInfoMultiRef = useRef<HTMLSelectElement | null>(null);

    const activeCharJson = useMemo(() => {
        if (!activeChar) return '';
        if (typeof activeChar.json_data === 'string' && activeChar.json_data) {
            return activeChar.json_data;
        }
        try {
            return JSON.stringify(activeChar);
        } catch {
            return '';
        }
    }, [activeChar]);

    const presetNameList = useMemo(() => Object.keys(presetNames), [presetNames]);

    useEffect(() => {
        const el = worldInfoMultiRef.current;
        if (!el || worldNames.length < 0) return;
        const selectedSet = new Set(selectedWorldInfo);
        for (const opt of Array.from(el.options)) {
            opt.selected = selectedSet.has(opt.value);
        }
    }, [worldNames, selectedWorldInfo]);

    return (
        <div className="hidden" aria-hidden="true" data-st-compat-bridge="true">
            <select id="world_editor_select" value={selectedWorldInfo[0] ?? ''} onChange={() => {}}>
                <option value="">-- None --</option>
                {worldNames.map((w) => (
                    <option key={w} value={w}>
                        {w}
                    </option>
                ))}
            </select>

            <select id="world_info" ref={worldInfoMultiRef} multiple value={selectedWorldInfo} onChange={() => {}}>
                {worldNames.map((w) => (
                    <option key={w} value={w}>
                        {w}
                    </option>
                ))}
            </select>

            <input id="openai_max_context" type="number" readOnly value={Number(oai?.openai_max_context ?? 128000)} />
            <input id="openai_max_tokens" type="number" readOnly value={Number(oai?.openai_max_tokens ?? 2048)} />
            <input id="temp_openai" type="number" readOnly value={Number(oai?.temp_openai ?? 1)} />
            <input id="top_p_openai" type="number" readOnly value={Number(oai?.top_p_openai ?? 1)} />
            <input id="freq_pen_openai" type="number" readOnly value={Number(oai?.freq_pen_openai ?? 0)} />
            <input id="pres_pen_openai" type="number" readOnly value={Number(oai?.pres_pen_openai ?? 0)} />
            <input id="stream_toggle" type="checkbox" readOnly checked={Boolean(oai?.stream_openai)} />
            <input
                id="oai_max_context_unlocked"
                type="checkbox"
                readOnly
                checked={Boolean(oai?.max_context_unlocked)}
            />

            <div id="rm_api_block">
                <select id="main_api" value="openai" onChange={() => {}}>
                    <option value="openai">Chat Completion</option>
                    <option value="novel">NovelAI</option>
                </select>
                <select
                    id="chat_completion_source"
                    value={String(oai?.chat_completion_source ?? CHAT_COMPLETION_SOURCES.OPENAI)}
                    onChange={() => {}}
                >
                    {ALL_SOURCES.map((src) => (
                        <option key={src} value={src}>
                            {src}
                        </option>
                    ))}
                </select>
            </div>

            <select
                id="settings_preset_openai"
                value={String(oai?.preset_settings_openai ?? 'Default')}
                onChange={() => {}}
            >
                {presetNameList.map((name) => (
                    <option key={name} value={name}>
                        {name}
                    </option>
                ))}
            </select>

            <input
                id="character_world"
                type="text"
                readOnly
                value={String(activeChar?.data?.extensions?.world ?? '')}
            />
            <textarea id="character_json_data" readOnly value={activeCharJson} />
            <textarea id="extension_floating_prompt" readOnly value={String(chatMetadata?.note_prompt ?? '')} />
            <input id="your_name" type="text" readOnly value={name1} />
            <input id="avatar_url_pole" type="text" readOnly value={activeChar?.avatar ?? ''} />
            <input id="character_name_pole" type="text" readOnly value={activeChar?.name ?? ''} />
        </div>
    );
}
