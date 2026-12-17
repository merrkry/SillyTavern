import { Buffer } from 'node:buffer';
import { Router } from 'express';
import { asyncHandler } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = Router();

interface VolcengineStreamLine {
    data?: string;
    code?: number;
    message?: string;
}

router.post(
    '/generate-voice',
    asyncHandler(async (req, res) => {
        try {
            let providerEndpoint = req.body.provider_endpoint as string | undefined;
            if (!providerEndpoint) {
                console.warn('Volcengine endpoint not set, use default endpoint instead');
                providerEndpoint = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';
            }

            const appId = readSecret(req.user.directories, SECRET_KEYS.VOLCENGINE_APP_ID);
            const accessKey = readSecret(req.user.directories, SECRET_KEYS.VOLCENGINE_ACCESS_KEY);

            if (!appId || !accessKey) {
                console.warn('Volcengine generate-voice request missing required parameters appId or accessKey');
                return res.sendStatus(403);
            }

            const resourceId = req.body.resource_id;
            const text = req.body.text;
            const voiceSpeaker = req.body.voice_speaker;

            if (!resourceId || !text || !voiceSpeaker) {
                console.warn(
                    'Volcengine generate-voice request missing required parameters resourceId or text or voice_speaker',
                );
                return res.sendStatus(400);
            }

            const response = await fetch(providerEndpoint, {
                method: 'POST',
                headers: {
                    'X-Api-App-Id': appId || '',
                    'X-Api-Access-Key': accessKey || '',
                    'X-Api-Resource-Id': String(resourceId || ''),
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    req_params: {
                        text,
                        speaker: voiceSpeaker,
                        audio_params: {
                            format: 'mp3',
                            speech_rate: Number.parseInt(String(req.body.speed || '0'), 10),
                        },
                        additions: JSON.stringify({
                            mute_cut_threshold: '400',
                            mute_cut_remain_ms: '1',
                            explicit_language: 'crosslingual',
                            enable_language_detector: true,
                            disable_markdown_filter: true,
                            cache_config: {
                                use_cache: true,
                                text_type: 1,
                            },
                        }),
                    },
                }),
            });

            if (!response.ok) {
                const logid = response.headers.get('X-Tt-Logid') || '';
                console.warn('Volcengine Request failed', response.status, response.statusText, logid);
                return res
                    .header('X-Tt-Logid', logid)
                    .status(500)
                    .send(`TTS Generation Failed: ${response.statusText}`);
            }

            if (!response.body) {
                throw new Error('Response body is null');
            }

            const decoder = new TextDecoder();
            const audioChunks: Buffer[] = [];
            let buffer = '';

            const processLine = (line: string, throwOnParseError: boolean): void => {
                if (!line.trim()) {
                    return;
                }

                let parsed: VolcengineStreamLine;
                try {
                    parsed = JSON.parse(line) as VolcengineStreamLine;
                } catch (e) {
                    if (throwOnParseError) {
                        throw new Error(`Error parsing final Volcengine TTS stream line: ${e}`, { cause: e });
                    }
                    console.error('Error parsing Volcengine TTS stream line:', e);
                    return;
                }

                const { data, code, message } = parsed;
                if (code !== 0 && code !== 20000000) {
                    throw new Error(`Volcengine TTS stream line code ${code}, ${message}`);
                }
                if (data) {
                    audioChunks.push(Buffer.from(data, 'base64'));
                }
            };

            const reader = response.body.getReader();
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) {
                        break;
                    }
                    buffer += decoder.decode(value, { stream: true });

                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        processLine(line, false);
                    }
                }
            } finally {
                reader.releaseLock();
            }

            buffer += decoder.decode();
            if (buffer.trim()) {
                processLine(buffer, true);
            }

            const finalAudioData = Buffer.concat(audioChunks);
            res.set('Content-Type', 'audio/mpeg');
            return res.status(200).send(finalAudioData);
        } catch (error) {
            console.error('Volcengine generate-voice fetch failed', error);
            return res.status(500).send(`TTS Generation Failed: ${error}`);
        }
    }),
);
