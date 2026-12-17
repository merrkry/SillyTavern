import { Buffer } from 'node:buffer';
import path from 'node:path';
import express from 'express';
import { asyncHandler, attachAbortOnClose, isValidUrl, joinUrl, tryParse } from '../../core/util.js';
import { readSecret, SECRET_KEYS } from '../secrets.js';

/**
 * Sleeps for `ms` milliseconds, resolving early with `false` if `signal` is aborted.
 */
function abortableDelay(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) {
        return Promise.resolve(false);
    }
    return new Promise((resolve) => {
        const onAbort = () => {
            clearTimeout(timer);
            resolve(false);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve(true);
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function getClosestAspectRatio(width: number, height: number): string {
    const minAspect = 9 / 21;
    const maxAspect = 21 / 9;
    const currentAspect = width / height;

    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const simplifyRatio = (w: number, h: number): string => {
        const divisor = gcd(w, h);
        return `${w / divisor}:${h / divisor}`;
    };

    if (currentAspect < minAspect) {
        const adjustedHeight = Math.round(width / minAspect);
        return simplifyRatio(width, adjustedHeight);
    }
    if (currentAspect > maxAspect) {
        const adjustedWidth = Math.round(height * maxAspect);
        return simplifyRatio(adjustedWidth, height);
    }
    return simplifyRatio(width, height);
}

export const bflRouter = express.Router();

bflRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        const controller = new AbortController();
        const detachAbort = attachAbortOnClose(request, response, () => controller.abort());

        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.BFL);

            if (!key) {
                console.warn('BFL key not found.');
                return response.sendStatus(400);
            }

            const requestBody: Record<string, unknown> = {
                prompt: request.body.prompt,
                steps: request.body.steps,
                guidance: request.body.guidance,
                width: request.body.width,
                height: request.body.height,
                prompt_upsampling: request.body.prompt_upsampling,
                seed: request.body.seed ?? null,
                safety_tolerance: 6, // being least strict
                output_format: 'jpeg',
            };

            if (String(request.body.model).endsWith('-ultra')) {
                requestBody.aspect_ratio = getClosestAspectRatio(
                    Number(request.body.width),
                    Number(request.body.height),
                );
                delete requestBody.steps;
                delete requestBody.guidance;
                delete requestBody.width;
                delete requestBody.height;
                delete requestBody.prompt_upsampling;
            }

            if (String(request.body.model).endsWith('-pro-1.1')) {
                delete requestBody.steps;
                delete requestBody.guidance;
            }

            console.debug('BFL request:', requestBody);

            const result = await fetch(`https://api.bfl.ai/v1/${request.body.model}`, {
                method: 'POST',
                body: JSON.stringify(requestBody),
                headers: {
                    'Content-Type': 'application/json',
                    'x-key': key,
                },
                signal: controller.signal,
            });

            if (!result.ok) {
                console.warn('BFL returned an error.');
                return response.sendStatus(500);
            }

            const taskData = (await result.json()) as { id?: string; polling_url?: string };
            const pollingUrl = taskData.polling_url ?? `https://api.bfl.ai/v1/get_result?id=${taskData.id}`;

            const MAX_ATTEMPTS = 100;
            for (let i = 0; i < MAX_ATTEMPTS; i++) {
                const shouldContinue = await abortableDelay(2500, controller.signal);
                if (!shouldContinue) {
                    return response.status(500).json({ error: 'BFL image generation aborted by client' });
                }

                // The bfl.ai API requires authentication on the polling request as well
                const statusResult = await fetch(pollingUrl, {
                    headers: {
                        'x-key': key,
                    },
                    signal: controller.signal,
                });

                if (!statusResult.ok) {
                    const text = await statusResult.text();
                    console.warn('BFL returned an error.', text);
                    return response.sendStatus(500);
                }

                const statusData = (await statusResult.json()) as {
                    status?: string;
                    result?: { sample?: string };
                };

                if (statusData?.status === 'Pending') {
                    continue;
                }

                if (statusData?.status === 'Ready') {
                    const sample = statusData.result?.sample;
                    if (!sample) {
                        throw new Error('BFL returned Ready status without image sample URL.', { cause: statusData });
                    }
                    const fetchResult = await fetch(sample, { signal: controller.signal });
                    if (!fetchResult.ok) {
                        throw new Error(`Failed to fetch BFL image: HTTP ${fetchResult.status}`);
                    }
                    const fetchData = await fetchResult.arrayBuffer();
                    const image = Buffer.from(fetchData).toString('base64');
                    return response.send({ image });
                }

                throw new Error('BFL failed to generate image.', { cause: statusData });
            }

            console.warn('BFL image generation timed out after maximum polling attempts.');
            return response.status(504).json({ error: 'BFL image generation timed out' });
        } catch (error) {
            console.error(error);
            if (!response.headersSent) {
                return response.sendStatus(500);
            }
            return undefined;
        } finally {
            detachAbort();
        }
    }),
);

export const falaiRouter = express.Router();

interface FalModelItem {
    title: string;
    modelUrl: string;
}

interface FalModelsResponse {
    items?: FalModelItem[];
    page: number;
    pages: number;
}

falaiRouter.post(
    '/models',
    asyncHandler(async (_request, response) => {
        try {
            const modelsUrl = new URL('https://fal.ai/api/models?categories=text-to-image');
            let page = 1;
            let modelsResponse: FalModelsResponse | null = null;
            let models: FalModelItem[] = [];

            do {
                modelsUrl.searchParams.set('page', page.toString());
                const result = await fetch(modelsUrl);

                if (!result.ok) {
                    console.warn('FAL.AI returned an error.', result.status, result.statusText);
                    throw new Error('FAL.AI request failed.');
                }

                modelsResponse = (await result.json()) as FalModelsResponse;
                if (!('items' in modelsResponse) || !Array.isArray(modelsResponse.items)) {
                    console.warn('FAL.AI returned invalid data.');
                    throw new Error('FAL.AI request failed.');
                }

                models = models.concat(
                    modelsResponse.items.filter(
                        (x) =>
                            !x.title.toLowerCase().includes('inpainting') &&
                            !x.title.toLowerCase().includes('control') &&
                            !x.title.toLowerCase().includes('upscale') &&
                            !x.title.toLowerCase().includes('lora'),
                    ),
                );

                page = modelsResponse.page + 1;
            } while (modelsResponse != null && page < modelsResponse.pages);

            const modelOptions = models
                .toSorted((a, b) => a.title.localeCompare(b.title))
                .map((x) => ({ value: x.modelUrl.split('fal-ai/')[1], text: x.title }))
                .map((x) => ({ ...x, text: `${x.text} (${x.value})` }));
            return response.send(modelOptions);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

falaiRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        const controller = new AbortController();
        const detachAbort = attachAbortOnClose(request, response, () => controller.abort());

        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.FALAI);

            if (!key) {
                console.warn('FAL.AI key not found.');
                return response.sendStatus(400);
            }

            const requestBody = {
                prompt: request.body.prompt,
                image_size: { width: request.body.width, height: request.body.height },
                num_inference_steps: request.body.steps,
                seed: request.body.seed ?? null,
                guidance_scale: request.body.guidance,
                enable_safety_checker: false, // Disable general safety checks
                safety_tolerance: 6, // Make Flux the least strict
            };

            console.debug('FAL.AI request:', requestBody);

            const result = await fetch(`https://queue.fal.run/fal-ai/${request.body.model}`, {
                method: 'POST',
                body: JSON.stringify(requestBody),
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Key ${key}`,
                },
                signal: controller.signal,
            });

            if (!result.ok) {
                console.warn('FAL.AI returned an error.');
                return response.sendStatus(500);
            }

            const taskData = (await result.json()) as { status_url?: string };
            const statusUrl = taskData.status_url;
            if (!statusUrl) {
                throw new Error('FAL.AI did not return a status URL.');
            }

            const MAX_ATTEMPTS = 100;
            for (let i = 0; i < MAX_ATTEMPTS; i++) {
                const shouldContinue = await abortableDelay(2500, controller.signal);
                if (!shouldContinue) {
                    return response.status(500).json({ error: 'FAL.AI image generation aborted by client' });
                }

                const statusResult = await fetch(statusUrl, {
                    headers: {
                        Authorization: `Key ${key}`,
                    },
                    signal: controller.signal,
                });

                if (!statusResult.ok) {
                    const text = await statusResult.text();
                    console.warn('FAL.AI returned an error.', text);
                    return response.sendStatus(500);
                }

                const statusData = (await statusResult.json()) as {
                    status?: string;
                    response_url?: string;
                };

                if (statusData?.status === 'IN_QUEUE' || statusData?.status === 'IN_PROGRESS') {
                    continue;
                }

                if (statusData?.status === 'COMPLETED') {
                    if (!statusData.response_url) {
                        throw new Error('FAL.AI returned COMPLETED without response_url.', { cause: statusData });
                    }

                    const resultFetch = await fetch(statusData.response_url, {
                        method: 'GET',
                        headers: {
                            Authorization: `Key ${key}`,
                        },
                        signal: controller.signal,
                    });

                    if (!resultFetch.ok) {
                        const text = await resultFetch.text();
                        throw new Error(`FAL.AI result fetch failed: HTTP ${resultFetch.status}`, { cause: text });
                    }

                    const resultData = (await resultFetch.json()) as {
                        detail?: Array<{ loc?: string[]; msg?: string }>;
                        images?: Array<{ url?: string }>;
                    };

                    if (resultData.detail !== null && resultData.detail !== undefined) {
                        const firstDetail = Array.isArray(resultData.detail) ? resultData.detail[0] : undefined;
                        const cause = firstDetail
                            ? `${firstDetail.loc?.[1]}: ${firstDetail.msg}`
                            : JSON.stringify(resultData.detail);
                        throw new Error('FAL.AI failed to generate image.', { cause });
                    }

                    const imageUrl = resultData?.images?.[0]?.url;
                    if (!imageUrl) {
                        throw new Error('FAL.AI did not return an image URL.');
                    }

                    // Do not forward FAL.AI API credentials to the signed CDN image URL
                    const imageFetch = await fetch(imageUrl, { signal: controller.signal });
                    if (!imageFetch.ok) {
                        throw new Error(`Failed to fetch FAL.AI generated image: HTTP ${imageFetch.status}`);
                    }

                    const fetchData = await imageFetch.arrayBuffer();
                    const image = Buffer.from(fetchData).toString('base64');
                    return response.send({ image });
                }

                throw new Error('FAL.AI failed to generate image.', { cause: statusData });
            }

            console.warn('FAL.AI image generation timed out after maximum polling attempts.');
            return response.status(504).json({ error: 'FAL.AI image generation timed out' });
        } catch (error) {
            console.error(error);
            if (!response.headersSent) {
                const detail = error instanceof Error ? (error.cause ?? error.message) : String(error);
                return response.status(500).send(detail);
            }
            return undefined;
        } finally {
            detachAbort();
        }
    }),
);

export const zaiRouter = express.Router();

zaiRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        const controller = new AbortController();
        const detachAbort = attachAbortOnClose(request, response, () => controller.abort());

        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ZAI);

            if (!key) {
                console.warn('Z.AI key not found.');
                return response.sendStatus(400);
            }

            console.debug('Z.AI image request:', request.body);

            // Always use Common API for image generation (Coding API has stricter rate limits)
            const generateResponse = await fetch('https://api.z.ai/api/paas/v4/images/generations', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify({
                    prompt: request.body.prompt,
                    model: request.body.model,
                    quality: request.body.quality,
                    size: request.body.size,
                }),
                signal: controller.signal,
            });

            if (!generateResponse.ok) {
                const text = await generateResponse.text();
                console.warn('Z.AI returned an error.', text);
                return response.sendStatus(500);
            }

            const data = (await generateResponse.json()) as { data?: Array<{ url?: string }> };
            console.debug('Z.AI image response:', data);

            const urlString = String(data?.data?.[0]?.url ?? '');
            if (!urlString || !isValidUrl(urlString)) {
                console.warn('Z.AI returned an invalid image URL.');
                return response.sendStatus(500);
            }

            const url = new URL(urlString);
            if (!url.hostname.endsWith('.z.ai') && !url.hostname.endsWith('.ufileos.com')) {
                console.warn('Z.AI returned a URL with an unrecognized hostname.');
                return response.sendStatus(500);
            }

            const MAX_ATTEMPTS = 5;
            for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                const imageResponse = await fetch(url, { signal: controller.signal });
                if (!imageResponse.ok) {
                    // Sometimes the URL is valid but the image isn't immediately available
                    if (imageResponse.status === 404) {
                        console.info('Z.AI image not found yet, retrying...', { attempt: attempt + 1 });
                        const shouldContinue = await abortableDelay(1000, controller.signal);
                        if (!shouldContinue) {
                            return response.status(500).json({ error: 'Z.AI image generation aborted by client' });
                        }
                        continue;
                    }

                    console.warn(
                        'Z.AI image fetch returned an error. Status:',
                        imageResponse.status,
                        imageResponse.statusText,
                    );
                    return response.sendStatus(500);
                }

                const buffer = await imageResponse.arrayBuffer();
                const image = Buffer.from(buffer).toString('base64');
                const format = path.extname(url.pathname).substring(1).toLowerCase() || 'png';

                return response.send({ image, format });
            }

            console.warn('Z.AI image was not available after multiple attempts.');
            return response.status(504).json({ error: 'Z.AI image generation timed out' });
        } catch (error) {
            console.error(error);
            if (!response.headersSent) {
                return response.sendStatus(500);
            }
            return undefined;
        } finally {
            detachAbort();
        }
    }),
);

zaiRouter.post(
    '/generate-video',
    asyncHandler(async (request, response) => {
        const controller = new AbortController();
        const detachAbort = attachAbortOnClose(request, response, () => controller.abort());

        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ZAI);

            if (!key) {
                console.warn('Z.AI key not found.');
                return response.sendStatus(400);
            }

            console.debug('Z.AI video request:', request.body);

            const generateResponse = await fetch('https://api.z.ai/api/paas/v4/videos/generations', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify({
                    prompt: request.body.prompt,
                    model: request.body.model,
                    quality: request.body.quality,
                    size: request.body.size,
                    aspect_ratio: request.body.aspect_ratio,
                }),
                signal: controller.signal,
            });

            if (!generateResponse.ok) {
                const text = await generateResponse.text();
                console.warn('Z.AI returned an error.', text);
                return response.sendStatus(500);
            }

            const data = (await generateResponse.json()) as { id?: string };
            console.debug('Z.AI video response:', data);

            // Poll for video generation completion
            const MAX_ATTEMPTS = 30;
            for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                const shouldContinue = await abortableDelay(5000 + attempt * 1000, controller.signal);
                if (!shouldContinue) {
                    console.info('Z.AI video generation aborted by client');
                    return response.status(500).send('Video generation aborted by client');
                }

                console.debug(`Polling Z.AI video job ${data.id}, attempt ${attempt + 1}`);

                const pollResponse = await fetch(`https://api.z.ai/api/paas/v4/async-result/${data.id}`, {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${key}`,
                    },
                    signal: controller.signal,
                });

                if (!pollResponse.ok) {
                    const text = await pollResponse.text();
                    console.warn('Z.AI video job polling failed', pollResponse.statusText, text);
                    return response.status(500).send(text);
                }

                const pollResult = (await pollResponse.json()) as {
                    task_status?: string;
                    video_result?: Array<{ url?: string }>;
                };
                console.debug(`Z.AI video job status: ${pollResult.task_status}`);

                if (pollResult.task_status === 'FAIL') {
                    console.warn('Z.AI video generation failed', pollResult);
                    return response.status(500).send('Video generation failed');
                }

                if (pollResult.task_status === 'SUCCESS') {
                    console.debug('Z.AI video generation succeeded', pollResult);
                    const url = pollResult?.video_result?.[0]?.url;

                    if (!url || !isValidUrl(url)) {
                        console.warn('Z.AI returned an invalid video URL.');
                        return response.sendStatus(500);
                    }

                    const contentResponse = await fetch(url, { signal: controller.signal });
                    if (!contentResponse.ok) {
                        const text = await contentResponse.text();
                        console.warn('Z.AI video content fetch failed', contentResponse.statusText, text);
                        return response.status(500).send(text);
                    }

                    const contentBuffer = await contentResponse.arrayBuffer();
                    return response.send({ format: 'mp4', video: Buffer.from(contentBuffer).toString('base64') });
                }
            }

            console.warn('Z.AI video was not available after multiple attempts.');
            return response.status(504).json({ error: 'Z.AI video generation timed out' });
        } catch (error) {
            console.error(error);
            if (!response.headersSent) {
                return response.sendStatus(500);
            }
            return undefined;
        } finally {
            detachAbort();
        }
    }),
);

export const comfyRunPodRouter = express.Router();

comfyRunPodRouter.post(
    '/ping',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.COMFY_RUNPOD);

            if (!key) {
                console.warn('RunPod key not found.');
                return response.sendStatus(400);
            }

            const url = new URL(joinUrl(String(request.body.url ?? ''), '/health'));

            const result = await fetch(url, {
                method: 'GET',
                headers: { Authorization: `Bearer ${key}` },
            });
            if (!result.ok) {
                throw new Error('ComfyUI returned an error.');
            }

            const data = (await result.json()) as { workers?: { ready?: number } };
            if ((data.workers?.ready ?? 0) <= 0) {
                console.warn('No workers reported as ready.', data);
            }

            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

comfyRunPodRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        let jobId: string | undefined;
        let item: { filename?: string; data?: string } | undefined;

        const controller = new AbortController();
        const baseUrl = String(request.body.url ?? '');
        const key = readSecret(request.user.directories, SECRET_KEYS.COMFY_RUNPOD);

        const detachAbort = attachAbortOnClose(request, response, () => {
            if (!response.writableEnded && !item && jobId && key && baseUrl) {
                const interruptUrl = new URL(joinUrl(baseUrl, `/cancel/${jobId}`));
                fetch(interruptUrl, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${key}` },
                }).catch((cancelError) => {
                    console.warn('Failed to cancel ComfyUI RunPod job:', cancelError);
                });
            }
            controller.abort();
        });

        try {
            if (!key) {
                console.warn('RunPod key not found.');
                return response.sendStatus(400);
            }

            const url = new URL(joinUrl(baseUrl, '/run'));
            const workflow = JSON.parse(String(request.body.prompt)).prompt;
            const wrappedWorkflow = workflow?.input?.workflow ? workflow : { input: { workflow } };
            const runpodPrompt = JSON.stringify(wrappedWorkflow);

            console.debug('ComfyUI RunPod request:', wrappedWorkflow);

            const promptResult = await fetch(url, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                },
                body: runpodPrompt,
                signal: controller.signal,
            });
            if (!promptResult.ok) {
                const text = await promptResult.text();
                throw new Error('ComfyUI returned an error.', { cause: tryParse(text) });
            }

            const data = (await promptResult.json()) as { id?: string };
            jobId = data.id;
            if (!jobId) {
                throw new Error('ComfyUI RunPod did not return a job ID.');
            }

            const statusUrl = new URL(joinUrl(baseUrl, `/status/${jobId}`));
            const MAX_ATTEMPTS = 600;
            for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                if (controller.signal.aborted) {
                    return response.status(500).json({ error: 'ComfyUI RunPod generation aborted by client' });
                }

                const result = await fetch(statusUrl, {
                    method: 'GET',
                    headers: { Authorization: `Bearer ${key}` },
                    signal: controller.signal,
                });
                if (!result.ok) {
                    throw new Error('ComfyUI returned an error.');
                }

                const status = (await result.json()) as {
                    status?: string;
                    error?: unknown;
                    output?: { images?: Array<{ filename?: string; data?: string }> };
                };

                if (status.output?.images?.[0]) {
                    item = status.output.images[0];
                    break;
                }

                if (status.status === 'FAILED' || status.status === 'CANCELLED' || status.status === 'TIMED_OUT') {
                    throw new Error(`ComfyUI RunPod job ended with status ${status.status}`, { cause: status.error });
                }

                const shouldContinue = await abortableDelay(500, controller.signal);
                if (!shouldContinue) {
                    return response.status(500).json({ error: 'ComfyUI RunPod generation aborted by client' });
                }
            }

            if (!item) {
                console.warn('ComfyUI RunPod generation timed out after maximum polling attempts.');
                return response.status(504).json({ error: 'ComfyUI RunPod generation timed out' });
            }

            const format =
                path
                    .extname(item.filename || '')
                    .slice(1)
                    .toLowerCase() || 'png';
            return response.send({ format, data: item.data });
        } catch (error) {
            console.error('ComfyUI error:', error);
            if (!response.headersSent) {
                const message = error instanceof Error ? error.message : String(error);
                return response.status(500).send(message);
            }
            return undefined;
        } finally {
            detachAbort();
        }
    }),
);
