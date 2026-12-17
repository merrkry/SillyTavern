import express from 'express';
import { bflRouter, comfyRunPodRouter, falaiRouter, zaiRouter } from './polling.js';
import {
    aimlapiRouter,
    chutesRouter,
    electronhubRouter,
    huggingfaceRouter,
    nanogptRouter,
    pollinationsRouter,
    stabilityRouter,
    togetherRouter,
    workersaiRouter,
    xaiRouter,
} from './providers.js';

export const router = express.Router();

router.use('/comfyrunpod', comfyRunPodRouter);
router.use('/together', togetherRouter);
router.use('/pollinations', pollinationsRouter);
router.use('/stability', stabilityRouter);
router.use('/huggingface', huggingfaceRouter);
router.use('/chutes', chutesRouter);
router.use('/electronhub', electronhubRouter);
router.use('/nanogpt', nanogptRouter);
router.use('/bfl', bflRouter);
router.use('/falai', falaiRouter);
router.use('/xai', xaiRouter);
router.use('/aimlapi', aimlapiRouter);
router.use('/zai', zaiRouter);
router.use('/workersai', workersaiRouter);
