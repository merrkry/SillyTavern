import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import PNGtext from 'png-chunk-text';
import extract from 'png-chunks-extract';
import encode from './png-encode.js';

/**
 * Writes Character metadata to a PNG image buffer.
 * Writes both 'chara' (V2) and 'ccv3' (V3) chunks before IEND.
 */
export const write = (image: Buffer | Uint8Array, data: string): Buffer => {
    const chunks = extract(new Uint8Array(image));
    const tEXtChunks = chunks.filter((chunk) => chunk.name === 'tEXt');

    // Remove existing chara / ccv3 tEXt chunks
    for (const tEXtChunk of tEXtChunks) {
        const decoded = PNGtext.decode(tEXtChunk.data);
        const keyword = decoded.keyword.toLowerCase();
        if (keyword === 'chara' || keyword === 'ccv3') {
            const index = chunks.indexOf(tEXtChunk);
            if (index !== -1) {
                chunks.splice(index, 1);
            }
        }
    }

    // Add new v2 chunk before the IEND chunk
    const base64EncodedData = Buffer.from(data, 'utf8').toString('base64');
    chunks.splice(-1, 0, PNGtext.encode('chara', base64EncodedData));

    // Try adding v3 chunk before the IEND chunk
    try {
        const v3Data = JSON.parse(data) as Record<string, unknown>;
        v3Data.spec = 'chara_card_v3';
        v3Data.spec_version = '3.0';

        const base64EncodedV3Data = Buffer.from(JSON.stringify(v3Data), 'utf8').toString('base64');
        chunks.splice(-1, 0, PNGtext.encode('ccv3', base64EncodedV3Data));
    } catch {
        // Ignore errors when adding v3 chunk
    }

    return Buffer.from(encode(chunks));
};

/**
 * Reads Character metadata from a PNG image buffer.
 * Supports both V2 (chara) and V3 (ccv3). V3 (ccv3) takes precedence.
 */
export const read = (image: Buffer | Uint8Array): string => {
    const chunks = extract(new Uint8Array(image));

    const textChunks = chunks.filter((chunk) => chunk.name === 'tEXt').map((chunk) => PNGtext.decode(chunk.data));

    if (textChunks.length === 0) {
        console.error('PNG metadata does not contain any text chunks.');
        throw new Error('No PNG metadata.');
    }

    const ccv3Index = textChunks.findIndex((chunk) => chunk.keyword.toLowerCase() === 'ccv3');
    if (ccv3Index > -1) {
        return Buffer.from(textChunks[ccv3Index].text, 'base64').toString('utf8');
    }

    const charaIndex = textChunks.findIndex((chunk) => chunk.keyword.toLowerCase() === 'chara');
    if (charaIndex > -1) {
        return Buffer.from(textChunks[charaIndex].text, 'base64').toString('utf8');
    }

    console.error('PNG metadata does not contain any character data.');
    throw new Error('No PNG metadata.');
};

/**
 * Parses a card image and returns the character metadata.
 */
export const parse = async (cardUrl: string, format?: string): Promise<string> => {
    const fileFormat = format === undefined ? 'png' : format;

    switch (fileFormat) {
        case 'png': {
            const buffer = fs.readFileSync(cardUrl);
            return read(buffer);
        }
    }

    throw new Error('Unsupported format');
};
