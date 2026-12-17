import type { UserDirectoryList, UserProfile } from '../../shared/types.js';

export * from '../../shared/constants.js';

export const PUBLIC_DIRECTORIES = {
    images: 'public/img/',
    backups: 'backups/',
    sounds: 'public/sounds',
    extensions: 'public/scripts/extensions',
    globalExtensions: 'public/scripts/extensions/third-party',
} as const;

export const SETTINGS_FILE = 'settings.json';

export const USER_DIRECTORY_TEMPLATE: Readonly<UserDirectoryList> = Object.freeze({
    root: '',
    thumbnails: 'thumbnails',
    thumbnailsBg: 'thumbnails/bg',
    thumbnailsAvatar: 'thumbnails/avatar',
    thumbnailsPersona: 'thumbnails/persona',
    worlds: 'worlds',
    user: 'user',
    avatars: 'User Avatars',
    userImages: 'user/images',
    groups: 'groups',
    groupChats: 'group chats',
    chats: 'chats',
    characters: 'characters',
    backgrounds: 'backgrounds',
    novelAI_Settings: 'NovelAI Settings',
    openAI_Settings: 'OpenAI Settings',
    themes: 'themes',
    movingUI: 'movingUI',
    extensions: 'extensions',
    instruct: 'instruct',
    context: 'context',
    quickreplies: 'QuickReplies',
    assets: 'assets',
    files: 'user/files',
    vectors: 'vectors',
    backups: 'backups',
    sysprompt: 'sysprompt',
    reasoning: 'reasoning',
});

export function createDefaultUser(): Readonly<UserProfile> {
    return Object.freeze({
        handle: 'default-user',
        name: 'User',
        created: Date.now(),
        password: '',
        admin: true,
        enabled: true,
        salt: '',
    });
}

export const DEFAULT_USER: Readonly<UserProfile> = createDefaultUser();

export const UPLOADS_DIRECTORY = '_uploads';

export const AVATAR_WIDTH = 512;
export const AVATAR_HEIGHT = 768;
export const DEFAULT_AVATAR_PATH = './public/img/ai4.png';
