import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../packages/core/src/constants';
import { TEMPLATE_RELEASES } from '../../packages/core/src/template-releases';

const CATEGORIES = ['project', 'mod', 'workshop', 'language'] as const;

describe('template releases', () => {
    it('records a non-empty release for every template category', () => {
        for (const category of CATEGORIES) {
            expect(TEMPLATE_RELEASES[category], category).toMatch(
                /^[0-9A-Za-z._-]+$/,
            );
        }
    });

    it('the default template refs are the recorded releases', () => {
        for (const category of CATEGORIES) {
            expect(DEFAULT_TEMPLATES[category].ref, category).toBe(
                TEMPLATE_RELEASES[category],
            );
        }
    });

    it('every pin entry is in tag mode', () => {
        const config: { name: string; mode: string }[] = JSON.parse(
            readFileSync('scripts/template-pin.json', 'utf8'),
        );
        expect(config.map((entry) => [entry.name, entry.mode])).toEqual([
            ['.template-project', 'tag'],
            ['.template-mod', 'tag'],
            ['.template-workshop', 'tag'],
            ['.template-language', 'tag'],
        ]);
    });

    it('the extension manifest has no default for a template ref', () => {
        const manifest = JSON.parse(
            readFileSync('packages/vscode-extension/package.json', 'utf8'),
        );
        const { properties } = manifest.contributes.configuration;
        for (const category of CATEGORIES) {
            expect(
                properties[`pzstudio.templates.${category}.ref`].default,
                category,
            ).toBeUndefined();
        }
    });
});
