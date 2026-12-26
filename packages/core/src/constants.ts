import { TemplateCategory, ITemplateConfig } from './project';
import { TEMPLATE_RELEASES } from './template-releases';

/**
 * File extensions that must never be treated as text when doing
 * content replacements (e.g. mod id renames). Reading these as utf-8
 * and writing them back would silently corrupt the files.
 */
export const BINARY_FILE_EXTENSIONS = new Set([
    '.bmp',
    '.dds',
    '.jpg',
    '.jpeg',
    '.mp3',
    '.ogg',
    '.otf',
    '.pal',
    '.png',
    '.tga',
    '.ttf',
    '.vox',
    '.wav',
    '.webp',
]);

export const DEFAULT_TEMPLATES: Record<TemplateCategory, ITemplateConfig> = {
    project: {
        url: 'https://github.com/escapepz/pzstudio-template-project.git',
        ref: TEMPLATE_RELEASES.project,
    },
    mod: {
        url: 'https://github.com/escapepz/pzstudio-template-mod.git',
        ref: TEMPLATE_RELEASES.mod,
    },
    workshop: {
        url: 'https://github.com/escapepz/pzstudio-template-workshop.git',
        ref: TEMPLATE_RELEASES.workshop,
    },
    language: {
        url: 'https://github.com/escapepz/pzstudio-template-language.git',
        ref: TEMPLATE_RELEASES.language,
    },
};
