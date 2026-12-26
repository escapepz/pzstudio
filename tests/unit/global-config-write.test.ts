import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import {
    getConfigPath,
    readGlobalConfig,
    resetGlobalConfigFallbackNotice,
    writeGlobalConfig,
} from '../../packages/cli/src/lib/templateManager';
import type { GlobalConfig } from '../../packages/cli/src/lib/templateManager';
import { CliError } from '../../packages/cli/src/lib/errors';

// The real filesystem, except readFileSync, writeFileSync and renameSync. The
// module under test imports them by name, so a spy on the real fs object never
// reaches it; here the named export and the default export share one mock each
// that forwards to the real call.
vi.mock('fs', async () => {
    const actual = await vi.importActual<typeof import('fs')>('fs');
    const mocks = {
        readFileSync: vi.fn(actual.readFileSync),
        writeFileSync: vi.fn(actual.writeFileSync),
        renameSync: vi.fn(actual.renameSync),
    };
    return {
        ...actual,
        ...mocks,
        default: { ...actual.default, ...mocks },
    };
});

// tests/setup/vitest.setup.ts points os.homedir() at a fresh temp home for
// every test, so getConfigDir() never reaches the real ~/.pzstudio.
const configDir = (): string => join(homedir(), '.pzstudio');
const configPath = (): string => getConfigPath();
const tempPath = (): string => `${configPath()}.${process.pid}.tmp`;

const reads = vi.mocked(fs.readFileSync);
const writes = vi.mocked(fs.writeFileSync);
const renames = vi.mocked(fs.renameSync);
const writtenPaths = (): unknown[] => writes.mock.calls.map((call) => call[0]);

let realFs: typeof fs;

beforeEach(async () => {
    realFs = await vi.importActual<typeof import('fs')>('fs');
    reads.mockReset();
    writes.mockReset();
    renames.mockReset();
    reads.mockImplementation(realFs.readFileSync);
    writes.mockImplementation(realFs.writeFileSync);
    renames.mockImplementation(realFs.renameSync);
});

const sample = (outdir = 'D:/mods'): GlobalConfig => ({
    templates: {},
    useSymlinks: true,
    outdir,
});

function seed(body: string): void {
    realFs.mkdirSync(configDir(), { recursive: true });
    realFs.writeFileSync(configPath(), body, 'utf-8');
}

const onDisk = (): string => realFs.readFileSync(configPath(), 'utf-8');

const tempLeftovers = (): string[] =>
    fs.readdirSync(configDir()).filter((name) => name.endsWith('.tmp'));

function refusal(body: string, arrange: () => void = () => {}): CliError {
    seed(body);
    arrange();
    let caught: unknown;
    try {
        writeGlobalConfig(sample());
    } catch (e) {
        caught = e;
    }
    expect(caught).toBeInstanceOf(CliError);
    expect(writes).not.toHaveBeenCalled();
    expect(renames).not.toHaveBeenCalled();
    expect(onDisk()).toBe(body);
    return caught as CliError;
}

function refuseRename(): void {
    throw Object.assign(new Error('EPERM: operation not permitted, rename'), {
        code: 'EPERM',
    });
}

describe('writeGlobalConfig', () => {
    it('writeGlobalConfig replaces the file through a temp file and leaves no .tmp', () => {
        seed(JSON.stringify({ outdir: 'C:/old' }));

        writeGlobalConfig(sample('C:/new'));

        expect(writtenPaths()).toEqual([tempPath()]);
        expect(renames.mock.calls).toEqual([[tempPath(), configPath()]]);
        expect(JSON.parse(onDisk()).outdir).toBe('C:/new');
        expect(tempLeftovers()).toEqual([]);
    });

    it('refuses to overwrite an unparseable config.json', () => {
        const error = refusal('{ malformed');

        expect(error.problem).toBe(
            'Cannot save ~/.pzstudio/config.json: the existing file is not valid.',
        );
        expect(error.cause).toContain('JSON');
        expect(error.tryHint).toBe(
            'Fix the file, or delete it to start from the defaults.',
        );
    });

    it('refuses to overwrite a config.json that fails validation', () => {
        const error = refusal('{"useSymlinks":"yes"}');

        expect(error.problem).toBe(
            'Cannot save ~/.pzstudio/config.json: the existing file is not valid.',
        );
        expect(error.cause).toContain('useSymlinks');
    });

    it('refuses to overwrite a config.json it cannot read', () => {
        const error = refusal('{"outdir":"C:/old"}', () => {
            reads.mockImplementationOnce(() => {
                throw Object.assign(
                    new Error("EACCES: permission denied, read 'config.json'"),
                    { code: 'EACCES' },
                );
            });
        });

        expect(error.cause).toContain('EACCES');
    });

    it.each(['[]', '"text"', 'null', '5'])(
        'refuses valid JSON that is not an object: %j',
        (body) => {
            const error = refusal(body);

            expect(error.problem).toBe(
                'Cannot save ~/.pzstudio/config.json: the existing file is not valid.',
            );
            expect(error.cause).toContain('plain object');
        },
    );

    it('still creates a missing config and still replaces a valid one', () => {
        writeGlobalConfig(sample());
        expect(JSON.parse(onDisk()).outdir).toBe('D:/mods');

        seed('{"outdir":"C:/old"}');
        writeGlobalConfig(sample('C:/new'));

        expect(JSON.parse(onDisk()).outdir).toBe('C:/new');
        expect(tempLeftovers()).toEqual([]);
    });

    it('still replaces an empty file: empty is missing keys, not damage', () => {
        seed('');

        writeGlobalConfig(sample());

        expect(JSON.parse(onDisk()).outdir).toBe('D:/mods');
    });

    it('retries a refused rename and then writes directly, leaving no .tmp', () => {
        seed(JSON.stringify({ outdir: 'C:/old' }));
        renames.mockImplementation(() => {
            refuseRename();
        });

        writeGlobalConfig(sample('C:/new'));

        expect(renames.mock.calls.length).toBeGreaterThan(1);
        expect(writtenPaths()).toEqual([tempPath(), configPath()]);
        expect(onDisk()).toBe(JSON.stringify(sample('C:/new'), null, 4));
        expect(tempLeftovers()).toEqual([]);
    });

    it('a rename refused once succeeds on retry without a direct write', () => {
        seed(JSON.stringify({ outdir: 'C:/old' }));
        renames.mockImplementationOnce(() => {
            refuseRename();
        });

        writeGlobalConfig(sample('C:/new'));

        expect(renames.mock.calls.length).toBe(2);
        expect(writtenPaths()).toEqual([tempPath()]);
        expect(JSON.parse(onDisk()).outdir).toBe('C:/new');
        expect(tempLeftovers()).toEqual([]);
    });
});

describe('readGlobalConfig on a config it cannot use', () => {
    beforeEach(() => {
        resetGlobalConfigFallbackNotice();
    });

    function recordingIo() {
        const warn = vi.fn();
        return {
            warn,
            io: {
                logger: {
                    log: vi.fn(),
                    info: vi.fn(),
                    warn,
                    error: vi.fn(),
                },
            },
        };
    }

    it('an unparseable config warns once per invocation, whoever reads it', () => {
        seed('{ bad');
        const first = recordingIo();
        const second = recordingIo();

        expect(readGlobalConfig(false, first.io).useSymlinks).toBe(true);
        readGlobalConfig(true, second.io);

        expect(first.warn).toHaveBeenCalledTimes(1);
        expect(second.warn).not.toHaveBeenCalled();
        const text = String(first.warn.mock.calls[0][0]);
        expect(text).toContain('config.json');
        expect(text).toContain('Continuing with in-memory defaults');

        resetGlobalConfigFallbackNotice();
        readGlobalConfig(false, second.io);

        expect(first.warn).toHaveBeenCalledTimes(1);
        expect(second.warn).toHaveBeenCalledTimes(1);
    });

    it('a config that fails validation warns once, naming the errors', () => {
        seed('{"useSymlinks":"yes"}');
        const { warn, io } = recordingIo();

        readGlobalConfig(true, io);
        readGlobalConfig(true, io);
        readGlobalConfig(false, io);

        expect(warn).toHaveBeenCalledTimes(1);
        const text = String(warn.mock.calls[0][0]);
        expect(text).toContain('Validation failed for global config');
        expect(text).toContain('useSymlinks');
        expect(text).toContain('Continuing with in-memory defaults');
    });
});
