import { Buffer } from 'node:buffer';
import express from 'express';
import { asyncHandler, tryParse } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = express.Router();

const AUDIO_MIME_TYPES: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    pcm: 'audio/pcm',
    flac: 'audio/flac',
    aac: 'audio/aac',
};

function getAudioMimeType(format: string): string {
    return AUDIO_MIME_TYPES[format] || 'audio/mpeg';
}

router.post(
    '/generate-voice',
    asyncHandler(async (request, response) => {
        try {
            const {
                text,
                voiceId,
                apiHost = 'https://api.minimax.io',
                model = 'speech-02-hd',
                speed = 1.0,
                volume = 1.0,
                pitch = 1.0,
                audioSampleRate = 32000,
                bitrate = 128000,
                format = 'mp3',
                language,
            } = request.body;

            const apiKey = readSecret(request.user.directories, SECRET_KEYS.MINIMAX);

            if (!text || !voiceId || !apiKey) {
                console.warn('MiniMax TTS: Missing required parameters');
                return response
                    .status(400)
                    .json({ error: 'Missing required parameters: text, voiceId, and apiKey are required' });
            }

            const requestBody: Record<string, unknown> = {
                model,
                text,
                stream: false,
                voice_setting: {
                    voice_id: voiceId,
                    speed: Number(speed),
                    vol: Number(volume),
                    pitch: Number(pitch),
                },
                audio_setting: {
                    sample_rate: Number(audioSampleRate),
                    bitrate: Number(bitrate),
                    format,
                    channel: 1,
                },
            };

            if (language) {
                requestBody.lang = language;
            }

            const apiUrl = `${apiHost}/v1/t2a_v2`;

            console.debug('MiniMax TTS Request:', {
                url: apiUrl,
                body: {
                    ...requestBody,
                    voice_setting: {
                        ...(requestBody.voice_setting as Record<string, unknown>),
                        voice_id: '[REDACTED]',
                    },
                },
            });

            const apiResponse = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                    'MM-API-Source': 'SillyTavern-TTS',
                },
                body: JSON.stringify(requestBody),
            });

            if (!apiResponse.ok) {
                let errorMessage = `HTTP ${apiResponse.status}`;

                try {
                    const errorText = await apiResponse.text();
                    const errorData = tryParse<Record<string, any>>(errorText);

                    if (errorData && typeof errorData === 'object') {
                        console.error('MiniMax TTS API error (JSON):', errorData);

                        const baseResp = errorData.base_resp;
                        if (baseResp && baseResp.status_code !== 0) {
                            if (baseResp.status_code === 1004) {
                                errorMessage = 'Authentication failed - Please check your API key and API host';
                            } else {
                                errorMessage = `API Error: ${baseResp.status_msg}`;
                            }
                        } else {
                            errorMessage =
                                errorData.error?.message ||
                                errorData.message ||
                                errorData.detail ||
                                `HTTP ${apiResponse.status}`;
                        }
                    } else {
                        console.error('MiniMax TTS API error (Text):', errorText);
                        if (errorText && errorText.length > 500) {
                            errorMessage = `HTTP ${apiResponse.status}: Response too large (${errorText.length} characters)`;
                        } else {
                            errorMessage = errorText || `HTTP ${apiResponse.status}`;
                        }
                    }
                } catch (readError) {
                    console.error('MiniMax TTS: Failed to read error response:', readError);
                    errorMessage = `HTTP ${apiResponse.status}: Unable to read error details`;
                }

                console.error('MiniMax TTS API request failed:', errorMessage);
                return response.status(500).json({ error: errorMessage });
            }

            let responseData: Record<string, any>;
            try {
                responseData = (await apiResponse.json()) as Record<string, any>;
                console.debug('MiniMax TTS Response received');
            } catch (jsonError) {
                console.error('MiniMax TTS: Failed to parse response as JSON:', jsonError);
                return response.status(500).json({ error: 'Invalid response format from MiniMax API' });
            }

            const baseResp = responseData?.base_resp;
            if (baseResp && baseResp.status_code !== 0) {
                const errorMessage =
                    baseResp.status_code === 1004
                        ? 'Authentication failed - Please check your API key and API host'
                        : `API Error: ${baseResp.status_msg}`;
                console.error('MiniMax TTS API error:', baseResp);
                return response.status(500).json({ error: errorMessage });
            }

            if (responseData.data?.audio) {
                const hexAudio: unknown = responseData.data.audio;

                if (!hexAudio || typeof hexAudio !== 'string') {
                    console.error('MiniMax TTS: Invalid audio data format');
                    return response.status(500).json({ error: 'Invalid audio data format' });
                }

                const cleanHex = hexAudio.replace(/^0x/, '').replace(/\s/g, '');

                if (!/^[0-9a-fA-F]*$/.test(cleanHex)) {
                    console.error('MiniMax TTS: Invalid hex string format');
                    return response.status(500).json({ error: 'Invalid audio data format' });
                }

                const paddedHex = cleanHex.length % 2 === 0 ? cleanHex : `0${cleanHex}`;

                try {
                    if (paddedHex.length === 0) {
                        console.error('MiniMax TTS: Failed to parse hex string');
                        return response.status(500).json({ error: 'Invalid hex string format' });
                    }

                    const audioBuffer = Buffer.from(paddedHex, 'hex');

                    if (audioBuffer.length === 0) {
                        console.error('MiniMax TTS: Audio conversion resulted in empty array');
                        return response.status(500).json({ error: 'Audio data conversion failed' });
                    }

                    console.debug(
                        `MiniMax TTS: Converted ${paddedHex.length} hex characters to ${audioBuffer.length} bytes`,
                    );

                    const mimeType = getAudioMimeType(String(format));
                    response.setHeader('Content-Type', mimeType);
                    response.setHeader('Content-Length', audioBuffer.length);

                    return response.send(audioBuffer);
                } catch (conversionError) {
                    const message =
                        conversionError instanceof Error ? conversionError.message : String(conversionError);
                    console.error('MiniMax TTS: Audio conversion error:', conversionError);
                    return response.status(500).json({ error: `Audio data conversion failed: ${message}` });
                }
            }

            if (responseData.data?.url) {
                console.debug('MiniMax TTS: Received audio URL:', responseData.data.url);

                try {
                    const audioResponse = await fetch(String(responseData.data.url));
                    if (!audioResponse.ok) {
                        console.error('MiniMax TTS: Failed to fetch audio from URL:', audioResponse.status);
                        return response
                            .status(500)
                            .json({ error: `Failed to fetch audio from URL: ${audioResponse.status}` });
                    }

                    const audioBuffer = await audioResponse.arrayBuffer();
                    const mimeType = getAudioMimeType(String(format));

                    response.setHeader('Content-Type', mimeType);
                    response.setHeader('Content-Length', audioBuffer.byteLength);

                    return response.send(Buffer.from(audioBuffer));
                } catch (urlError) {
                    const message = urlError instanceof Error ? urlError.message : String(urlError);
                    console.error('MiniMax TTS: Error fetching audio from URL:', urlError);
                    return response.status(500).json({ error: `Failed to fetch audio: ${message}` });
                }
            }

            const errorMessage = responseData.base_resp?.status_msg || responseData.error?.message || 'Unknown error';
            console.error('MiniMax TTS: No valid audio data in response:', responseData);
            return response.status(500).json({ error: `API Error: ${errorMessage}` });
        } catch (error) {
            console.error('MiniMax TTS generation failed:', error);
            return response.status(500).json({ error: 'Internal server error' });
        }
    }),
);
