import { createJimp } from '@jimp/core';
import bmp, { msBmp } from '@jimp/js-bmp';
import gif from '@jimp/js-gif';
import tiff from '@jimp/js-tiff';
import * as contain from '@jimp/plugin-contain';
import * as cover from '@jimp/plugin-cover';
import * as crop from '@jimp/plugin-crop';
import * as resize from '@jimp/plugin-resize';
import avif from '@jimp/wasm-avif';
import jpeg from '@jimp/wasm-jpeg';
import png from '@jimp/wasm-png';
import webp from '@jimp/wasm-webp';

const Jimp = createJimp({
    formats: [webp, png, jpeg, avif, bmp, msBmp, gif, tiff],
    plugins: [contain.methods, cover.methods, crop.methods, resize.methods],
});

const JimpMime = {
    bmp: bmp().mime,
    gif: gif().mime,
    jpeg: jpeg().mime,
    png: png().mime,
    tiff: tiff().mime,
} as const;

export default Jimp;
export { Jimp, JimpMime };
