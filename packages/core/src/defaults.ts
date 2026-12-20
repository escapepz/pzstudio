import type { IProjectConfig } from './project';

/**
 * Fills the documented defaults into a raw project config object (mutating
 * it) and returns it typed. Passing an optional onVerbose hook keeps the
 * host's diagnostic channel; core itself never prints.
 *
 * @param config The raw parsed config (any shape, may be null/undefined)
 * @param onVerbose Optional sink for defaulting diagnostics
 * @returns {IProjectConfig} The same object with defaults applied
 */
export function applyProjectDefaults(
    config: any,
    onVerbose?: (message: string) => void,
): IProjectConfig {
    const verbose = onVerbose ?? ((_message: string) => {});
    if (!config) return config;

    if (!config.workshop) config.workshop = {};
    if (config.excludes === undefined) {
        verbose(`Defaulting excludes to empty list`);
        config.excludes = [];
    }

    if (config.mods) {
        for (const modId in config.mods) {
            const mod = config.mods[modId];
            if (mod.poster === undefined) {
                verbose(`Mod '${modId}' defaulting poster to: poster.png`);
                mod.poster = 'poster.png';
            }
            if (mod.icon === undefined) {
                verbose(`Mod '${modId}' defaulting icon to: icon.png`);
                mod.icon = 'icon.png';
            }
            if (!mod.build) mod.build = {};
            if (mod.build.modInfo === undefined) {
                mod.build.modInfo = 'auto-if-missing';
            }
        }
    }

    return config as IProjectConfig;
}

/**
 * Converts a human title into a filesystem-safe Unix-compatible mod id:
 * lowercased, spaces collapsed to underscores, everything outside
 * [a-z0-9_] stripped, camelCase preserved.
 */
export function formatTitleToId(title: string): string {
    return title
        .toLowerCase()
        .replace(/\s+/g, '_')
        .replace(/[^a-z0-9_]/g, '');
}

const UNSAFE_FOLDER_NAME_CHARS = /[\\/:*?"<>|]/;

const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function hasControlCharacter(value: string): boolean {
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f) return true;
    }
    return false;
}

/**
 * Decides whether a mod id is safe to use as a folder name: the id is the
 * mod's folder name and a path segment inside the build output. An id is
 * rejected when it is empty, consists only of dots, holds one of
 * / \ : * ? " < > |, holds a control character (U+0000–U+001F, U+007F), or
 * is a Windows reserved device name with or without an extension (con, prn,
 * aux, nul, com1–com9, lpt1–lpt9). Everything else is accepted, dots, spaces
 * and non-ASCII letters included.
 *
 * @param id The mod id (a key under "mods" in project.json)
 * @returns {boolean} True when the id can be used as a folder name
 */
export function isValidModId(id: string): boolean {
    if (id === '') return false;
    if (/^\.+$/.test(id)) return false;
    if (UNSAFE_FOLDER_NAME_CHARS.test(id)) return false;
    if (hasControlCharacter(id)) return false;
    if (WINDOWS_DEVICE_NAME.test(id)) return false;
    return true;
}
