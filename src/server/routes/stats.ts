import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import writeFileAtomic from 'write-file-atomic';
import { getAllUserHandles, getUserDirectories } from '../core/users.js';
import { asyncHandler } from '../core/util.js';

const { readFile, readdir, stat } = fs.promises;

const STATS_FILE = 'stats.json';
const STATS_CONCURRENCY = 8;

const monthNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
];

export interface CharacterStats {
    total_gen_time: number;
    user_word_count: number;
    non_user_word_count: number;
    user_msg_count: number;
    non_user_msg_count: number;
    total_swipe_count: number;
    chat_size: number;
    date_last_chat: number;
    date_first_chat: number;
}

export interface UserStatsMap {
    timestamp?: number;
    [characterFile: string]: CharacterStats | number | undefined;
}

interface ChatMetrics {
    totalGenTime: number;
    userWordCount: number;
    nonUserWordCount: number;
    userMsgCount: number;
    nonUserMsgCount: number;
    totalSwipeCount: number;
    firstChatTime: number;
}

interface ParsedChatLine {
    mes?: unknown;
    is_user?: unknown;
    gen_started?: string | number | Date;
    gen_finished?: string | number | Date;
    swipes?: unknown[];
    swipe_info?: Array<{ gen_started?: string | number | Date; gen_finished?: string | number | Date } | null>;
    send_date?: string | number | Date;
}

const STATS = new Map<string, UserStatsMap>();
const TIMESTAMPS = new Map<string, number>();
let saveInterval: NodeJS.Timeout | null = null;

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
    if (items.length === 0) return [];
    const results = Array.from<R>({ length: items.length });
    let nextIndex = 0;
    const workerCount = Math.min(limit, items.length);

    const workers = Array.from({ length: workerCount }, async () => {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            results[index] = await worker(items[index]);
        }
    });

    await Promise.all(workers);
    return results;
}

function convertFromMeridiemBased(
    _match: string,
    month: string,
    day: string,
    year: string,
    hour: string,
    minute: string,
    meridiem: string,
): string {
    const monthNum = monthNames.indexOf(month) + 1;
    const hour24 =
        meridiem.toLowerCase() === 'pm' ? (Number.parseInt(hour, 10) % 12) + 12 : Number.parseInt(hour, 10) % 12;
    return `${year}-${monthNum}-${day.padStart(2, '0')}T${hour24.toString().padStart(2, '0')}:${minute.padStart(2, '0')}:00`;
}

function convertFromHumanized(
    _match: string,
    year: string,
    month: string,
    day: string,
    hour: string,
    min: string,
    sec: string,
    ms?: string,
): string {
    const msSuffix = typeof ms !== 'undefined' ? `.${ms.padStart(3, '0')}` : '';
    return `${year.padStart(4, '0')}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${min.padStart(2, '0')}:${sec.padStart(2, '0')}${msSuffix}Z`;
}

/**
 * Converts a timestamp (Unix ms, humanized ST string, meridiem date string, ISO 8601, or Date)
 * into milliseconds since Unix epoch, or 0 if unparseable.
 */
function parseTimestamp(timestamp: string | number | Date | null | undefined): number {
    if (!timestamp) {
        return 0;
    }

    if (timestamp instanceof Date) {
        return timestamp.getTime();
    }

    if (typeof timestamp === 'number' || /^\d+$/.test(timestamp)) {
        const unixTime = Number(timestamp);
        const isValid = Number.isFinite(unixTime) && !Number.isNaN(unixTime) && unixTime >= 0;
        if (!isValid) return 0;
        return new Date(unixTime).getTime();
    }

    const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
    if (isoPattern.test(timestamp)) {
        return new Date(timestamp).getTime();
    }

    const meridiemMatch = timestamp.match(/(\w+)\s(\d{1,2}),\s(\d{4})\s(\d{1,2}):(\d{1,2})(am|pm)/i);
    if (meridiemMatch) {
        const isoTimestamp = convertFromMeridiemBased(
            meridiemMatch[0],
            meridiemMatch[1],
            meridiemMatch[2],
            meridiemMatch[3],
            meridiemMatch[4],
            meridiemMatch[5],
            meridiemMatch[6],
        );
        return new Date(isoTimestamp).getTime();
    }

    const humanizedPatterns = [
        /(\d{4})-(\d{1,2})-(\d{1,2})@(\d{1,2})h(\d{1,2})m(\d{1,2})s(\d{1,3})ms/,
        /(\d{4})-(\d{1,2})-(\d{1,2})@(\d{1,2})h(\d{1,2})m(\d{1,2})s/,
        /(\d{4})-(\d{1,2})-(\d{1,2}) @(\d{1,2})h (\d{1,2})m (\d{1,2})s (\d{1,3})ms/,
    ];

    for (const pattern of humanizedPatterns) {
        const rgxMatch = timestamp.match(pattern);
        if (!rgxMatch) continue;
        const isoTimestamp = convertFromHumanized(
            rgxMatch[0],
            rgxMatch[1],
            rgxMatch[2],
            rgxMatch[3],
            rgxMatch[4],
            rgxMatch[5],
            rgxMatch[6],
            rgxMatch[7],
        );
        return new Date(isoTimestamp).getTime();
    }

    return 0;
}

/**
 * Collects and aggregates stats for all characters with bounded async concurrency.
 */
async function collectAndCreateStats(chatsPath: string, charactersPath: string): Promise<UserStatsMap> {
    const files = await readdir(charactersPath);
    const pngFiles = files.filter((file) => file.endsWith('.png'));

    const statsArr = await mapWithConcurrency(pngFiles, STATS_CONCURRENCY, (file) => calculateStats(chatsPath, file));

    const finalStats: UserStatsMap = {};
    for (const entry of statsArr) {
        Object.assign(finalStats, entry);
    }
    finalStats.timestamp = Date.now();
    return finalStats;
}

/**
 * Recreates the stats object for a user.
 */
export async function recreateStats(handle: string, chatsPath: string, charactersPath: string): Promise<void> {
    console.info('Collecting and creating stats for user:', handle);
    const stats = await collectAndCreateStats(chatsPath, charactersPath);
    STATS.set(handle, stats);
    await saveStatsToFile();
}

/**
 * Loads each user's stats file into memory, recreating missing or corrupted stats.
 */
export async function init(): Promise<void> {
    try {
        const userHandles = await getAllUserHandles();
        for (const handle of userHandles) {
            const directories = getUserDirectories(handle);
            try {
                const statsFilePath = path.join(directories.root, STATS_FILE);
                const statsFileContent = await readFile(statsFilePath, 'utf-8');
                STATS.set(handle, JSON.parse(statsFileContent) as UserStatsMap);
            } catch (err) {
                const code = (err as NodeJS.ErrnoException)?.code;
                if (code === 'ENOENT' || err instanceof SyntaxError) {
                    await recreateStats(handle, directories.chats, directories.characters);
                } else {
                    throw err;
                }
            }
        }
    } catch (err) {
        console.error('Failed to initialize stats:', err);
    }

    if (saveInterval) {
        clearInterval(saveInterval);
    }
    saveInterval = setInterval(saveStatsToFile, 5 * 60 * 1000);
    saveInterval.unref();
}

/**
 * Saves modified stats for all users to disk.
 */
async function saveStatsToFile(): Promise<void> {
    const userHandles = await getAllUserHandles();
    for (const handle of userHandles) {
        const charStats = STATS.get(handle);
        if (!charStats) {
            continue;
        }
        const lastSaveTimestamp = TIMESTAMPS.get(handle) || 0;
        if (typeof charStats.timestamp === 'number' && charStats.timestamp > lastSaveTimestamp) {
            try {
                const directories = getUserDirectories(handle);
                const statsFilePath = path.join(directories.root, STATS_FILE);
                await writeFileAtomic(statsFilePath, JSON.stringify(charStats));
                TIMESTAMPS.set(handle, Date.now());
            } catch (error) {
                console.error('Failed to save stats to file.', error);
            }
        }
    }
}

/**
 * Persists pending stats before shutdown.
 */
export async function onExit(): Promise<void> {
    if (saveInterval) {
        clearInterval(saveInterval);
        saveInterval = null;
    }
    try {
        await saveStatsToFile();
    } catch (err) {
        console.error('Failed to write stats to file:', err);
    }
}

async function readAndParseFile(filepath: string): Promise<string[]> {
    try {
        const file = await readFile(filepath, 'utf8');
        return file.split('\n');
    } catch (error) {
        console.error(`Error reading file at ${filepath}: ${error}`);
        return [];
    }
}

function calculateGenTime(genStarted: string | number | Date, genFinished: string | number | Date): number {
    const startDate = new Date(genStarted);
    const endDate = new Date(genFinished);
    return Number(endDate) - Number(startDate);
}

function countWordsInString(str: string): number {
    const match = str.match(/\b\w+\b/g);
    return match ? match.length : 0;
}

/**
 * Calculates statistics for a single character's chat directory asynchronously.
 */
async function calculateStats(chatsPath: string, item: string): Promise<Record<string, CharacterStats>> {
    const chatDir = path.join(chatsPath, item.replace('.png', ''));
    const stats: CharacterStats = {
        total_gen_time: 0,
        user_word_count: 0,
        non_user_word_count: 0,
        user_msg_count: 0,
        non_user_msg_count: 0,
        total_swipe_count: 0,
        chat_size: 0,
        date_last_chat: 0,
        date_first_chat: new Date('9999-12-31T23:59:59.999Z').getTime(),
    };
    const uniqueGenStartTimes = new Set<string>();

    let chats: string[];
    try {
        chats = await readdir(chatDir);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            console.error(`Error reading chat directory ${chatDir}:`, error);
        }
        return { [item]: stats };
    }

    for (const chat of chats) {
        const chatFilePath = path.join(chatDir, chat);
        let chatStat: fs.Stats;
        try {
            chatStat = await stat(chatFilePath);
            if (!chatStat.isFile()) {
                continue;
            }
        } catch {
            continue;
        }

        const result = await calculateTotalGenTimeAndWordCount(chatDir, chat, uniqueGenStartTimes);
        stats.total_gen_time += result.totalGenTime || 0;
        stats.user_word_count += result.userWordCount || 0;
        stats.non_user_word_count += result.nonUserWordCount || 0;
        stats.user_msg_count += result.userMsgCount || 0;
        stats.non_user_msg_count += result.nonUserMsgCount || 0;
        stats.total_swipe_count += result.totalSwipeCount || 0;

        stats.chat_size += chatStat.size;
        stats.date_last_chat = Math.max(stats.date_last_chat, Math.floor(chatStat.mtimeMs));
        stats.date_first_chat = Math.min(stats.date_first_chat, result.firstChatTime);
    }

    return { [item]: stats };
}

function setCharStats(handle: string, stats: UserStatsMap): void {
    stats.timestamp = Date.now();
    STATS.set(handle, stats);
}

async function calculateTotalGenTimeAndWordCount(
    chatDir: string,
    chat: string,
    uniqueGenStartTimes: Set<string>,
): Promise<ChatMetrics> {
    const filepath = path.join(chatDir, chat);
    const lines = await readAndParseFile(filepath);

    let totalGenTime = 0;
    let userWordCount = 0;
    let nonUserWordCount = 0;
    let nonUserMsgCount = 0;
    let userMsgCount = 0;
    let totalSwipeCount = 0;
    let firstChatTime = new Date('9999-12-31T23:59:59.999Z').getTime();

    for (const line of lines) {
        if (!line.length) continue;

        try {
            const json = JSON.parse(line) as ParsedChatLine;
            if (typeof json.mes === 'string' && json.mes) {
                const hash = crypto.createHash('sha256').update(json.mes).digest('hex');
                if (uniqueGenStartTimes.has(hash)) {
                    continue;
                }
                if (hash) {
                    uniqueGenStartTimes.add(hash);
                }
            }

            if (json.gen_started && json.gen_finished) {
                const genTime = calculateGenTime(json.gen_started, json.gen_finished);
                totalGenTime += genTime;

                if (Array.isArray(json.swipes) && !json.swipe_info) {
                    totalGenTime += genTime * json.swipes.length;
                }
            }

            if (typeof json.mes === 'string' && json.mes) {
                const wordCount = countWordsInString(json.mes);
                if (json.is_user) {
                    userWordCount += wordCount;
                    userMsgCount++;
                } else {
                    nonUserWordCount += wordCount;
                    nonUserMsgCount++;
                }
            }

            if (Array.isArray(json.swipes) && json.swipes.length > 1) {
                totalSwipeCount += json.swipes.length - 1;
                for (let i = 1; i < json.swipes.length; i++) {
                    const swipeText = json.swipes[i];
                    if (typeof swipeText !== 'string') continue;

                    const wordCount = countWordsInString(swipeText);
                    if (json.is_user) {
                        userWordCount += wordCount;
                        userMsgCount++;
                    } else {
                        nonUserWordCount += wordCount;
                        nonUserMsgCount++;
                    }
                }
            }

            if (Array.isArray(json.swipe_info) && json.swipe_info.length > 1) {
                for (let i = 1; i < json.swipe_info.length; i++) {
                    const swipe = json.swipe_info[i];
                    if (swipe?.gen_started && swipe?.gen_finished) {
                        totalGenTime += calculateGenTime(swipe.gen_started, swipe.gen_finished);
                    }
                }
            }

            if (json.is_user) {
                firstChatTime = Math.min(parseTimestamp(json.send_date), firstChatTime);
            }
        } catch (error) {
            console.error(`Error parsing line ${line}: ${error}`);
        }
    }

    return {
        totalGenTime,
        userWordCount,
        nonUserWordCount,
        userMsgCount,
        nonUserMsgCount,
        totalSwipeCount,
        firstChatTime,
    };
}

export const router = express.Router();

router.post(
    '/get',
    asyncHandler((request, response) => {
        const stats = STATS.get(request.user.profile.handle) || {};
        return response.send(stats);
    }),
);

router.post(
    '/recreate',
    asyncHandler(async (request, response) => {
        try {
            await recreateStats(
                request.user.profile.handle,
                request.user.directories.chats,
                request.user.directories.characters,
            );
            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/update',
    asyncHandler((request, response) => {
        if (!request.body) return response.sendStatus(400);
        setCharStats(request.user.profile.handle, request.body as UserStatsMap);
        return response.sendStatus(200);
    }),
);
