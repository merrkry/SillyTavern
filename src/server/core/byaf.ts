import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { DEFAULT_AVATAR_PATH } from './constants.js';
import { extractFileFromZipBuffer } from './util.js';

export type ByafCharacterCard = TavernCardV2 & { create_date: string };

type ByafAiOutput = ByafAiMessage['outputs'][number];

interface ByafChatEntry {
    user_name?: string;
    character_name?: string;
    chat_metadata?: Record<string, unknown>;
    name?: string;
    is_user?: boolean;
    send_date?: string | number;
    mes?: string;
    swipes?: string[];
    swipe_id?: number;
}

function sortByTimestamp(newest: ByafAiOutput, curr: ByafAiOutput): ByafAiOutput {
    const aTime = new Date(newest.activeTimestamp);
    const bTime = new Date(curr.activeTimestamp);
    return aTime >= bTime ? newest : curr;
}

function getNewestAiMessage(message: ByafAiMessage): ByafAiOutput {
    return message.outputs.reduce(sortByTimestamp);
}

function getSwipesForAiMessage(aiMessage: ByafAiMessage): string[] {
    return aiMessage.outputs.map((output) => output.text);
}

/**
 * A parser for BYAF (Backyard Archive Format) files.
 */
export class ByafParser {
    #data: ArrayBufferLike | Uint8Array | Buffer;

    constructor(data: ArrayBufferLike | Uint8Array | Buffer) {
        this.#data = data;
    }

    /**
     * Replaces known macros in a string.
     */
    static replaceMacros(str?: string): string {
        return String(str || '')
            .replace(/#{user}:/gi, '{{user}}:')
            .replace(/#{character}:/gi, '{{char}}:')
            .replace(/{character}(?!})/gi, '{{char}}')
            .replace(/{user}(?!})/gi, '{{user}}');
    }

    /**
     * Formats example messages for a character.
     */
    static formatExampleMessages(examples?: ByafExampleMessage[]): string {
        if (!Array.isArray(examples)) {
            return '';
        }

        let formattedExamples = '';

        for (const example of examples) {
            if (!example?.text) {
                continue;
            }
            formattedExamples += `<START>\n${ByafParser.replaceMacros(example.text)}\n`;
        }

        return formattedExamples.trimEnd();
    }

    /**
     * Formats alternate greetings for a character.
     */
    private formatAlternateGreetings(scenarios?: Partial<ByafScenario>[]): string[] {
        if (!Array.isArray(scenarios) || scenarios.length <= 1) {
            return [];
        }

        const greetings = new Set<string>();
        const firstScenarioFirstMessage = scenarios[0]?.firstMessages?.[0]?.text;
        for (const scenario of scenarios
            .slice(1)
            .filter((s) => Array.isArray(s.firstMessages) && s.firstMessages.length > 0)) {
            // As per the BYAF spec, "firstMessages" array MUST contain AT MOST one message.
            const firstMessage = scenario.firstMessages?.[0];
            if (firstMessage?.text && firstMessage.text !== firstScenarioFirstMessage) {
                greetings.add(ByafParser.replaceMacros(firstMessage.text));
            }
        }
        return Array.from(greetings);
    }

    /**
     * Converts character book items to a structured format.
     */
    private convertCharacterBook(items?: ByafLoreItem[]): CharacterBook | undefined {
        if (!Array.isArray(items) || items.length === 0) {
            return undefined;
        }

        const book: CharacterBook = {
            entries: [],
            extensions: {},
        };

        items.forEach((item, index) => {
            if (!item) {
                return;
            }
            book.entries.push({
                keys: ByafParser.replaceMacros(item.key)
                    .split(',')
                    .map((key) => key.trim())
                    .filter(Boolean),
                content: ByafParser.replaceMacros(item.value),
                extensions: {},
                enabled: true,
                insertion_order: index,
            });
        });

        return book;
    }

    /**
     * Extracts a character object from BYAF buffer.
     */
    private async getCharacterFromManifest(
        manifest: ByafManifest,
    ): Promise<{ character: ByafCharacter; characterPath: string }> {
        const charactersArray = manifest?.characters;

        if (!Array.isArray(charactersArray)) {
            throw new Error('Invalid BYAF file: missing characters array');
        }

        if (charactersArray.length === 0) {
            throw new Error('Invalid BYAF file: characters array is empty');
        }

        if (charactersArray.length > 1) {
            console.warn(
                'Warning: BYAF manifest contains more than one character, only the first one will be imported',
            );
        }

        const characterPath = charactersArray[0];
        if (!characterPath) {
            throw new Error('Invalid BYAF file: missing character path');
        }

        const characterBuffer = await extractFileFromZipBuffer(this.#data, characterPath);
        if (!characterBuffer) {
            throw new Error('Invalid BYAF file: failed to extract character JSON');
        }

        try {
            const character = JSON.parse(characterBuffer.toString()) as ByafCharacter;
            return { character, characterPath };
        } catch (error) {
            console.error('Failed to parse character JSON from BYAF:', error);
            throw new Error('Invalid BYAF file: character is not a valid JSON', { cause: error });
        }
    }

    /**
     * Extracts all scenario objects from BYAF buffer.
     */
    private async getScenariosFromManifest(manifest: ByafManifest): Promise<Partial<ByafScenario>[]> {
        const scenariosArray = manifest?.scenarios;

        if (!Array.isArray(scenariosArray) || scenariosArray.length === 0) {
            console.warn('Warning: BYAF manifest contains no scenarios');
            return [{}];
        }

        const scenarios: Partial<ByafScenario>[] = [];

        for (const scenarioPath of scenariosArray) {
            const scenarioBuffer = await extractFileFromZipBuffer(this.#data, scenarioPath);
            if (!scenarioBuffer) {
                console.warn('Warning: failed to extract BYAF scenario JSON');
                continue;
            }
            try {
                scenarios.push(JSON.parse(scenarioBuffer.toString()) as Partial<ByafScenario>);
            } catch (error) {
                console.warn('Warning: BYAF scenario is not a valid JSON', error);
            }
        }

        if (scenarios.length === 0) {
            console.warn('Warning: BYAF manifest contains no valid scenarios');
            return [{}];
        }

        return scenarios;
    }

    /**
     * Extracts all character icon images from BYAF buffer.
     */
    private async getCharacterImages(
        character: ByafCharacter,
        characterPath: string,
    ): Promise<{ filename: string; image: Buffer; label: string }[]> {
        const defaultAvatarBuffer = await fsPromises.readFile(DEFAULT_AVATAR_PATH);
        const characterImages = character?.images;

        if (!Array.isArray(characterImages) || characterImages.length === 0) {
            console.warn('Warning: BYAF character has no images');
            return [{ filename: '', image: defaultAvatarBuffer, label: '' }];
        }

        const imageBuffers: { filename: string; image: Buffer; label: string }[] = [];
        const characterDir = path.posix.dirname(characterPath.replace(/\\/g, '/'));
        for (const image of characterImages) {
            const imagePath = image?.path;
            if (!imagePath) {
                console.warn('Warning: BYAF character image path is empty');
                continue;
            }

            const fullImagePath = path.posix.join(characterDir, imagePath.replace(/\\/g, '/'));
            const imageBuffer = await extractFileFromZipBuffer(this.#data, fullImagePath);
            if (!imageBuffer) {
                console.warn('Warning: failed to extract BYAF character image');
                continue;
            }

            imageBuffers.push({
                filename: path.basename(imagePath),
                image: imageBuffer,
                label: image.label || '',
            });
        }

        if (imageBuffers.length === 0) {
            console.warn('Warning: BYAF character has no valid images');
            return [{ filename: '', image: defaultAvatarBuffer, label: '' }];
        }
        return imageBuffers;
    }

    /**
     * Formats BYAF data as a character card.
     */
    private getCharacterCard(
        manifest: ByafManifest,
        character: ByafCharacter,
        scenarios: Partial<ByafScenario>[],
    ): ByafCharacterCard {
        return {
            spec: 'chara_card_v2',
            spec_version: '2.0',
            data: {
                name: character?.name || character?.displayName || '',
                description: ByafParser.replaceMacros(character?.persona),
                personality: '',
                scenario: ByafParser.replaceMacros(scenarios[0]?.narrative),
                first_mes: ByafParser.replaceMacros(scenarios[0]?.firstMessages?.[0]?.text),
                mes_example: ByafParser.formatExampleMessages(scenarios[0]?.exampleMessages),
                // Preserve the link to the author from BYAF manifest
                creator_notes: manifest?.author?.backyardURL || '',
                system_prompt: ByafParser.replaceMacros(scenarios[0]?.formattingInstructions),
                post_history_instructions: '',
                alternate_greetings: this.formatAlternateGreetings(scenarios),
                character_book: this.convertCharacterBook(character?.loreItems),
                // Preserve isNSFW flag since there are no tags in BYAF spec
                tags: character?.isNSFW ? ['nsfw'] : [],
                creator: manifest?.author?.name || '',
                character_version: '',
                extensions: character?.displayName ? { display_name: character.displayName } : {},
            },
            create_date: new Date().toISOString(),
        };
    }

    /**
     * Gets chat backgrounds from BYAF data mapped to their respective scenarios.
     */
    private async getChatBackgrounds(
        character: ByafCharacter,
        scenarios: Partial<ByafScenario>[],
    ): Promise<ByafChatBackground[]> {
        const backgrounds: ByafChatBackground[] = [];
        let i = 1;
        for (const scenario of scenarios) {
            const bgImagePath = scenario?.backgroundImage;
            if (bgImagePath) {
                const data = await extractFileFromZipBuffer(this.#data, bgImagePath);
                if (data) {
                    const existingIndex = backgrounds.findIndex((bg) => bg.data.compare(data) === 0);
                    if (existingIndex !== -1) {
                        backgrounds[existingIndex].paths.push(bgImagePath);
                        continue;
                    }
                    backgrounds.push({
                        name: `${character?.name} bg ${i++}`,
                        data,
                        paths: [bgImagePath],
                    });
                }
            }
        }
        return backgrounds;
    }

    /**
     * Gets the manifest from the BYAF data.
     */
    private async getManifest(): Promise<ByafManifest> {
        const manifestBuffer = await extractFileFromZipBuffer(this.#data, 'manifest.json');
        if (!manifestBuffer) {
            throw new Error('Failed to extract manifest.json from BYAF file');
        }

        const manifest: unknown = JSON.parse(manifestBuffer.toString());
        if (!manifest || typeof manifest !== 'object') {
            throw new Error('Invalid BYAF manifest');
        }

        return manifest as ByafManifest;
    }

    /**
     * Imports a chat from BYAF format.
     */
    static getChatFromScenario(
        scenario: Partial<ByafScenario>,
        userName: string,
        characterName: string,
        chatBackgrounds: ByafChatBackground[],
    ): string {
        const firstHumanWithDate = scenario?.messages?.find((m): m is ByafHumanMessage => 'createdAt' in m);
        const chatStartDate =
            !scenario?.messages || scenario.messages.length === 0
                ? new Date().toISOString()
                : (firstHumanWithDate?.createdAt ?? new Date().toISOString());
        const chatBackground =
            chatBackgrounds.find((bg) => bg.paths.includes(scenario?.backgroundImage || ''))?.name || '';

        const chat: ByafChatEntry[] = [
            {
                user_name: 'unused',
                character_name: 'unused',
                chat_metadata: {
                    scenario: scenario?.narrative ?? '',
                    mes_example: ByafParser.formatExampleMessages(scenario?.exampleMessages),
                    system_prompt: ByafParser.replaceMacros(scenario?.formattingInstructions),
                    mes_examples_optional: scenario?.canDeleteExampleMessages ?? false,
                    byaf_model_settings: {
                        model: scenario?.model ?? '',
                        temperature: scenario?.temperature ?? 1.2,
                        top_k: scenario?.topK ?? 40,
                        top_p: scenario?.topP ?? 0.9,
                        min_p: scenario?.minP ?? 0.1,
                        min_p_enabled: scenario?.minPEnabled ?? true,
                        repeat_penalty: scenario?.repeatPenalty ?? 1.05,
                        repeat_penalty_tokens: scenario?.repeatLastN ?? 256,
                        by_prompt_template: scenario?.promptTemplate ?? 'general',
                        grammar: scenario?.grammar ?? null,
                    },
                    chat_backgrounds: chatBackground ? [chatBackground] : [],
                    custom_background: chatBackground ? `url("${encodeURI(chatBackground)}")` : '',
                },
            },
        ];

        // Add the first message if it exists
        if (scenario?.firstMessages && scenario.firstMessages.length > 0 && scenario.firstMessages[0]?.text) {
            chat.push({
                name: characterName,
                is_user: false,
                send_date: chatStartDate,
                mes: scenario.firstMessages[0].text,
            });
        }

        const userMessages = scenario?.messages?.filter((msg): msg is ByafHumanMessage => msg.type === 'human');
        const characterMessages = scenario?.messages?.filter((msg): msg is ByafAiMessage => msg.type === 'ai');

        // Interleave user and character messages when counts match to repair old Backyard AI exports
        if (userMessages && characterMessages && userMessages.length === characterMessages.length) {
            for (let i = 0; i < userMessages.length; i++) {
                chat.push({
                    name: userName,
                    is_user: true,
                    send_date: Number(userMessages[i].createdAt),
                    mes: userMessages[i].text,
                });
                const aiMessage = getNewestAiMessage(characterMessages[i]);
                const aiSwipes = getSwipesForAiMessage(characterMessages[i]);
                chat.push({
                    name: characterName,
                    is_user: false,
                    send_date: Number(aiMessage.createdAt),
                    mes: aiMessage.text,
                    swipes: aiSwipes,
                    swipe_id: aiSwipes.indexOf(aiMessage.text),
                });
            }
        } else if (scenario?.messages) {
            for (const message of scenario.messages) {
                if (message.type === 'human') {
                    chat.push({
                        name: userName,
                        is_user: true,
                        send_date: Number(message.createdAt),
                        mes: message.text,
                    });
                } else {
                    const aiMessage = getNewestAiMessage(message);
                    const aiSwipes = getSwipesForAiMessage(message);
                    chat.push({
                        name: characterName,
                        is_user: false,
                        send_date: Number(aiMessage.createdAt),
                        mes: aiMessage.text,
                        swipes: aiSwipes,
                        swipe_id: aiSwipes.indexOf(aiMessage.text),
                    });
                }
            }
        } else {
            console.warn('Warning: BYAF scenario contained no messages property.');
        }

        return chat.map((obj) => JSON.stringify(obj)).join('\n');
    }

    /**
     * Parses the BYAF data.
     */
    async parse(): Promise<ByafParseResult> {
        const manifest = await this.getManifest();
        const { character, characterPath } = await this.getCharacterFromManifest(manifest);
        const scenarios = await this.getScenariosFromManifest(manifest);
        const images = await this.getCharacterImages(character, characterPath);
        const card = this.getCharacterCard(manifest, character, scenarios);
        const chatBackgrounds = await this.getChatBackgrounds(character, scenarios);
        return { card, images, scenarios, chatBackgrounds, character };
    }
}

export default ByafParser;
