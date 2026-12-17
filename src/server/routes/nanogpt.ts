import express from 'express';
import { asyncHandler } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = express.Router();
const API_NANOGPT = 'https://nano-gpt.com/api';

interface NanoGptUsageBucket {
    used: number;
    remaining: number;
    percentUsed: number;
    resetAt: number;
}

interface NanoGptSubscription {
    active: boolean;
    state: string;
    allowOverage: boolean;
    period: {
        currentPeriodEnd: string;
    };
    limits: {
        weeklyInputTokens: number;
        dailyInputTokens: number;
        dailyImages: number;
    };
    weekly_tokens: NanoGptUsageBucket | null;
    daily_tokens: NanoGptUsageBucket | null;
    daily_images: NanoGptUsageBucket | null;
}

interface NanoGptCreditsResult {
    usd_balance: number;
    nano_balance: number;
    subscription: NanoGptSubscription | null;
}

function parseNumber(value: unknown): number {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
}

function normalizeUsage(usage: unknown): NanoGptUsageBucket | null {
    if (!usage || typeof usage !== 'object') {
        return null;
    }

    const record = usage as Record<string, unknown>;
    return {
        used: parseNumber(record.used),
        remaining: parseNumber(record.remaining),
        percentUsed: parseNumber(record.percentUsed),
        resetAt: parseNumber(record.resetAt),
    };
}

router.post(
    '/credits',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.NANOGPT);

            if (!key) {
                console.warn('NanoGPT API key not found');
                return res.sendStatus(400);
            }

            const headers = {
                Accept: 'application/json',
                'x-api-key': key,
            };

            const [balanceReq, subReq] = await Promise.allSettled([
                fetch(`${API_NANOGPT}/check-balance`, { method: 'POST', headers }),
                fetch(`${API_NANOGPT}/subscription/v1/usage`, { method: 'GET', headers }),
            ]);

            if (balanceReq.status !== 'fulfilled' || !balanceReq.value.ok) {
                console.warn(
                    'NanoGPT balance request failed',
                    balanceReq.status === 'fulfilled' ? balanceReq.value.statusText : balanceReq.reason,
                );
                return res.sendStatus(500);
            }

            const balanceData = (await balanceReq.value.json()) as Record<string, unknown>;
            const result: NanoGptCreditsResult = {
                usd_balance: parseNumber(balanceData.usd_balance),
                nano_balance: parseNumber(balanceData.nano_balance),
                subscription: null,
            };

            if (subReq.status === 'fulfilled' && subReq.value.ok) {
                const subData = (await subReq.value.json()) as Record<string, any>;
                if (subData.active) {
                    result.subscription = {
                        active: true,
                        state: String(subData.state || ''),
                        allowOverage: Boolean(subData.allowOverage),
                        period: {
                            currentPeriodEnd: String(subData.period?.currentPeriodEnd || ''),
                        },
                        limits: {
                            weeklyInputTokens: parseNumber(subData.limits?.weeklyInputTokens),
                            dailyInputTokens: parseNumber(subData.limits?.dailyInputTokens),
                            dailyImages: parseNumber(subData.limits?.dailyImages),
                        },
                        weekly_tokens: normalizeUsage(subData.weeklyInputTokens),
                        daily_tokens: normalizeUsage(subData.dailyInputTokens),
                        daily_images: normalizeUsage(subData.dailyImages),
                    };
                }
            } else if (subReq.status === 'fulfilled') {
                console.warn('NanoGPT subscription usage request failed', subReq.value.statusText);
            } else {
                console.warn('NanoGPT subscription usage request failed', subReq.reason);
            }

            return res.json(result);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/models/providers',
    asyncHandler(async (req, res) => {
        try {
            const { model } = req.body;

            if (!model) {
                return res.status(400).json({ supportsProviderSelection: false, providers: [] });
            }

            const encodedModel = encodeURIComponent(String(model));
            const response = await fetch(`${API_NANOGPT}/models/${encodedModel}/providers`, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                },
            });

            if (!response.ok) {
                return res.json({ supportsProviderSelection: false, providers: [] });
            }

            const data = (await response.json()) as {
                supportsProviderSelection?: boolean;
                providers?: Array<{ available?: boolean; provider?: string }>;
            };
            const providers = Array.isArray(data?.providers)
                ? data.providers
                      .filter((p) => p?.available !== false)
                      .map((p) => p.provider)
                      .filter((p): p is string => Boolean(p))
                : [];

            return res.json({
                supportsProviderSelection: Boolean(data?.supportsProviderSelection),
                providers,
            });
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);
