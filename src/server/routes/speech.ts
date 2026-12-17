import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import express from 'express';
import mime from 'mime-types';
import { asyncHandler, forwardFetchResponse, getArrayBufferSlice } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = express.Router();

const pollinations = express.Router();

pollinations.post(
    '/voices',
    asyncHandler(async (req, res) => {
        try {
            const model = String(req.body.model || 'openai-audio');

            const response = await fetch('https://gen.pollinations.ai/text/models');

            if (!response.ok) {
                throw new Error('Failed to fetch Pollinations models');
            }

            const data = await response.json();

            if (!Array.isArray(data)) {
                throw new Error('Invalid data format received from Pollinations');
            }

            const audioModelData = data.find(
                (m: { name?: string; aliases?: string[]; voices?: unknown[] }) =>
                    m.name === model || m.aliases?.includes(model),
            );
            if (!audioModelData || !Array.isArray(audioModelData.voices)) {
                throw new Error('No voices found for the specified model');
            }

            return res.json(audioModelData.voices);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

pollinations.post(
    '/generate',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.POLLINATIONS);
            if (!key) {
                console.warn('No API key saved for Pollinations TTS.');
                return res.sendStatus(400);
            }

            const text = req.body.text;
            const model = req.body.model || 'openai-audio';
            const voice = req.body.voice || 'alloy';

            console.debug('Pollinations TTS request', { text, model, voice });

            const response = await fetch('https://gen.pollinations.ai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    model,
                    stream: false,
                    modalities: ['text', 'audio'],
                    seed: Math.floor(Math.random() * 2 ** 32),
                    audio: {
                        format: 'mp3',
                        voice,
                    },
                    messages: [
                        {
                            role: 'user',
                            content: text,
                        },
                    ],
                }),
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`Failed to generate audio from Pollinations: ${errorText}`);
            }

            const data = (await response.json()) as {
                choices?: Array<{ message?: { audio?: { data?: string } } }>;
            };
            const audioData = data?.choices?.[0]?.message?.audio?.data;

            if (!audioData) {
                console.warn('Pollinations TTS audio data is missing from the response');
                return res.sendStatus(500);
            }

            res.set('Content-Type', 'audio/mpeg');
            return res.send(Buffer.from(audioData, 'base64'));
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.use('/pollinations', pollinations);

const elevenlabs = express.Router();

elevenlabs.post(
    '/voices',
    asyncHandler(async (req, res) => {
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            const response = await fetch('https://api.elevenlabs.io/v1/voices', {
                headers: {
                    'xi-api-key': apiKey,
                },
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs voices fetch failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }

            const responseJson = await response.json();
            return res.json(responseJson);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

elevenlabs.post(
    '/voice-settings',
    asyncHandler(async (req, res) => {
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            const response = await fetch('https://api.elevenlabs.io/v1/voices/settings/default', {
                headers: {
                    'xi-api-key': apiKey,
                },
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs voice settings fetch failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }
            const responseJson = await response.json();
            return res.json(responseJson);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

elevenlabs.post(
    '/synthesize',
    asyncHandler(async (req, res) => {
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            const { voiceId, request } = req.body;

            if (!voiceId || !request) {
                console.warn('ElevenLabs synthesis request missing voiceId or request body');
                return res.sendStatus(400);
            }

            console.debug('ElevenLabs TTS request:', request);

            const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
                method: 'POST',
                headers: {
                    'xi-api-key': apiKey,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(request),
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs synthesis failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }

            res.set('Content-Type', 'audio/mpeg');
            await forwardFetchResponse(response, res);
            return undefined;
        } catch (error) {
            console.error(error);
            if (!res.headersSent) {
                return res.sendStatus(500);
            }
            return undefined;
        }
    }),
);

elevenlabs.post(
    '/history',
    asyncHandler(async (req, res) => {
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            const response = await fetch('https://api.elevenlabs.io/v1/history', {
                headers: {
                    'xi-api-key': apiKey,
                },
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs history fetch failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }

            const responseJson = await response.json();
            return res.json(responseJson);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

elevenlabs.post(
    '/history-audio',
    asyncHandler(async (req, res) => {
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            const { historyItemId } = req.body;
            if (!historyItemId) {
                console.warn('ElevenLabs history audio request missing historyItemId');
                return res.sendStatus(400);
            }

            console.debug('ElevenLabs history audio request for ID:', historyItemId);

            const response = await fetch(`https://api.elevenlabs.io/v1/history/${historyItemId}/audio`, {
                headers: {
                    'xi-api-key': apiKey,
                },
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs history audio fetch failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }

            res.set('Content-Type', 'audio/mpeg');
            await forwardFetchResponse(response, res);
            return undefined;
        } catch (error) {
            console.error(error);
            if (!res.headersSent) {
                return res.sendStatus(500);
            }
            return undefined;
        }
    }),
);

elevenlabs.post(
    '/voices/add',
    asyncHandler(async (req, res) => {
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            const { name, description, labels, files } = req.body;

            const formData = new FormData();
            formData.append('name', String(name || 'Custom Voice'));
            formData.append('description', String(description || 'Uploaded via SillyTavern'));
            formData.append('labels', String(labels || ''));

            const fileList = Array.isArray(files) ? files : [];
            for (const fileData of fileList) {
                const match = typeof fileData === 'string' ? /^data:(.+);base64,(.+)$/.exec(fileData) : null;
                const mimeType = match?.[1];
                const base64Data = match?.[2];
                if (!mimeType || !base64Data) {
                    console.warn('Invalid audio file data provided for ElevenLabs voice upload');
                    continue;
                }
                const buffer = Buffer.from(base64Data, 'base64');
                const blob = new Blob([getArrayBufferSlice(buffer)], { type: mimeType });
                formData.append('files', blob, `audio.${mime.extension(mimeType) || 'wav'}`);
            }

            console.debug('ElevenLabs voice upload request:', { name, description, labels, files: fileList.length });

            const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
                method: 'POST',
                headers: {
                    'xi-api-key': apiKey,
                },
                body: formData,
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs voice upload failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }

            const responseJson = await response.json();
            return res.json(responseJson);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

elevenlabs.post(
    '/recognize',
    asyncHandler(async (req, res) => {
        const uploadedFilePath = req.file?.path;
        try {
            const apiKey = readSecret(req.user.directories, SECRET_KEYS.ELEVENLABS);
            if (!apiKey) {
                console.warn('ElevenLabs API key not found');
                return res.sendStatus(400);
            }

            if (!uploadedFilePath) {
                console.warn('No audio file found');
                return res.sendStatus(400);
            }

            console.info('Processing audio file with ElevenLabs', uploadedFilePath);
            const audioBuffer = await fs.promises.readFile(uploadedFilePath);
            const formData = new FormData();
            formData.append('file', new Blob([getArrayBufferSlice(audioBuffer)], { type: 'audio/wav' }), 'audio.wav');
            formData.append('model_id', String(req.body.model ?? ''));

            const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
                method: 'POST',
                headers: {
                    'xi-api-key': apiKey,
                },
                body: formData,
            });

            if (!response.ok) {
                const text = await response.text();
                console.warn(`ElevenLabs speech recognition failed: HTTP ${response.status} - ${text}`);
                return res.sendStatus(500);
            }

            const responseJson = await response.json();
            console.debug('ElevenLabs speech recognition response:', responseJson);
            return res.json(responseJson);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        } finally {
            if (uploadedFilePath) {
                await fs.promises.unlink(uploadedFilePath).catch(() => {});
            }
        }
    }),
);

router.use('/elevenlabs', elevenlabs);
