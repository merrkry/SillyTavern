import css from '@adobe/css-tools';
import SVGInject from '@iconfu/svg-inject';
import { isProbablyReaderable, Readability } from '@mozilla/readability';
import * as Popper from '@popperjs/core';
import Bowser from 'bowser';
import chalk from 'chalk';
import * as chevrotain from 'chevrotain';
import DiffMatchPatch from 'diff-match-patch';
import DOMPurify from 'dompurify';
import droll from 'droll';
import { gzip, gzipSync } from 'fflate';
import Fuse from 'fuse.js';
import Handlebars from 'handlebars';
// Bundle common 35+ languages instead of all 190+ languages (~3x smaller client bundle).
import hljs from 'highlight.js/lib/common';
import { sha256 } from 'js-sha256';
import localforage from 'localforage';
import lodash from 'lodash';
import moment from 'moment';
import morphdom from 'morphdom';
import seedrandom from 'seedrandom';
import showdown from 'showdown';
import { toggle as slideToggle } from 'slidetoggle';
import yaml from 'yaml';

/**
 * Expose core libraries onto `window` for backwards compatibility with third-party extensions
 * such as JS-Slash-Runner that declare globals (`_`, `hljs`, `showdown`, `Popper`, `DOMPurify`, etc.).
 */
export function initLibraryShims(): void {
    if (typeof window === 'undefined') {
        return;
    }
    const win = window as unknown as Record<string, unknown>;
    const shims: Record<string, unknown> = {
        _: lodash,
        Fuse,
        DOMPurify,
        hljs,
        localforage,
        Handlebars,
        diff_match_patch: DiffMatchPatch,
        SVGInject,
        showdown,
        moment,
        Popper,
        droll,
    };
    for (const [key, value] of Object.entries(shims)) {
        if (!(key in win)) {
            win[key] = value;
        }
    }
}

export default {
    lodash,
    Fuse,
    DOMPurify,
    hljs,
    localforage,
    Handlebars,
    css,
    Bowser,
    DiffMatchPatch,
    Readability,
    isProbablyReaderable,
    SVGInject,
    showdown,
    moment,
    seedrandom,
    Popper,
    droll,
    morphdom,
    slideToggle,
    chalk,
    yaml,
    chevrotain,
    gzipSync,
    gzip,
    sha256,
};

export {
    lodash,
    Fuse,
    DOMPurify,
    hljs,
    localforage,
    Handlebars,
    css,
    Bowser,
    DiffMatchPatch,
    Readability,
    isProbablyReaderable,
    SVGInject,
    showdown,
    moment,
    seedrandom,
    Popper,
    droll,
    morphdom,
    slideToggle,
    chalk,
    yaml,
    chevrotain,
    gzipSync,
    gzip,
    sha256,
};
