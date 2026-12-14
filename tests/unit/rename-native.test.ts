import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectRewritableFiles } from '../../packages/cli/src/lib/helper';
import { createIgnoreFilter } from '../../packages/cli/src/lib/templateManager';
import { rewriteModIdTokensInFile } from '../../packages/cli/src/lib/commands/rename';
import * as logger from '../../packages/cli/src/lib/logger';

// The real filesystem, except renameSync and openSync. The modules under
// test import them by name, so a spy on the real fs object never reaches
// them; here the named export and the default export share one mock each
// that forwards to the real call.
vi.mock('fs', async () => {
    const actual = await vi.importActual<typeof import('fs')>('fs');
    const mocks = {
        renameSync: vi.fn(actual.renameSync),
        openSync: vi.fn(actual.openSync),
    };
    return {
        ...actual,
        ...mocks,
        default: { ...actual.default, ...mocks },
    };
});

vi.mock('../../packages/cli/src/lib/logger');

function probeJunctionSupport(): boolean {
    const probeDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'pz-junction-probe-'),
    );
    try {
        fs.symlinkSync(
            path.join(probeDir, 'target'),
            path.join(probeDir, 'link'),
            'junction',
        );
        return fs
            .readdirSync(probeDir, { withFileTypes: true })[0]
            .isSymbolicLink();
    } catch {
        return false;
    } finally {
        fs.rmSync(probeDir, { recursive: true, force: true, maxRetries: 5 });
    }
}

let sandbox: string;
let modRoot: string;

beforeEach(() => {
    sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-rename-native-'));
    modRoot = path.join(sandbox, 'old_mod');
    fs.mkdirSync(modRoot);
});

afterEach(() => {
    // A refusal installed by a case is spent by then; forward to the real calls again.
    vi.mocked(fs.renameSync).mockReset();
    vi.mocked(fs.openSync).mockReset();
    vi.clearAllMocks();
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5 });
});

function write(relative: string, content: string | Buffer): string {
    const file = path.join(modRoot, ...relative.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
}

const rel = (file: string) => path.relative(modRoot, file).replace(/\\/g, '/');

const yielded = () => collectRewritableFiles(modRoot).map(rel).sort();

describe('collectRewritableFiles on the real filesystem', () => {
    it('yields the text files and never .git or a non-text file', () => {
        write('mod.info', 'id=old_mod\n');
        write('42/media/lua/server/a.lua', 'SandboxVars.old_mod = 1\n');
        write('.git/config', 'url = git@github.com:who/old_mod.git\n');
        write('vendor/.git/config', 'url = git@github.com:who/old_mod.git\n');
        write('data.bin', Buffer.from('old_mod\0binary\0data'));
        write('latin1.txt', Buffer.from('caf\xe9 old_mod\n', 'latin1'));
        write(
            'utf16.txt',
            Buffer.concat([
                Buffer.from([0xff, 0xfe]),
                Buffer.from('id=old_mod\r\n', 'utf16le'),
            ]),
        );

        expect(yielded()).toEqual(['42/media/lua/server/a.lua', 'mod.info']);
    });

    it("skips what the mod's own ignore rules match and keeps what only the scaffold drops", () => {
        write('.gitignore', 'node_modules/\nexport/\n*.log\n*.md\n');
        write('.pzstudioignore', '!keep.log\n');
        write('mod.info', 'id=old_mod\n');
        write('node_modules/dep/index.js', 'module.exports = "old_mod";\n');
        write('export/notes.txt', 'exported old_mod\n');
        write('debug.log', 'old_mod\n');
        write('keep.log', 'kept old_mod\n');
        write('docs/readme.md', 'about old_mod\n');
        write('42/.gitignore', '*.txt\n');
        write('42/notes.txt', 'old_mod\n');
        write('42/readme.md', 'branch readme old_mod\n');
        write('.github/workflows/ci.yml', 'name: ci old_mod\n');
        write('.gitmodules', '[submodule "lib"]\npath = lib\n');
        write('.gitkeep', '');

        const files = yielded();
        expect(files).toEqual([
            '.github/workflows/ci.yml',
            '.gitignore',
            '.gitkeep',
            '.gitmodules',
            '.pzstudioignore',
            '42/.gitignore',
            '42/readme.md',
            'keep.log',
            'mod.info',
        ]);

        const scaffoldKeeps = createIgnoreFilter(modRoot);
        const scaffoldOnly = [
            '.github/workflows/ci.yml',
            '.gitkeep',
            '.gitmodules',
        ];
        for (const file of files.concat([
            'debug.log',
            'docs/readme.md',
            'export/notes.txt',
            'node_modules/dep/index.js',
            '42/notes.txt',
        ])) {
            expect(
                scaffoldKeeps(path.join(modRoot, ...file.split('/'))),
                file,
            ).toBe(scaffoldOnly.includes(file) ? false : files.includes(file));
        }
    });

    it('names each non-text file it skips in verbose output', () => {
        write('mod.info', 'id=old_mod\n');
        const bin = write('data.bin', Buffer.from('old_mod\0'));

        expect(yielded()).toEqual(['mod.info']);
        expect(logger.verbose).toHaveBeenCalledTimes(1);
        expect(logger.verbose).toHaveBeenCalledWith(
            `Skipping non-text file: ${bin}`,
        );
    });

    it('warns about a file it cannot read and leaves it out', async () => {
        const actual = await vi.importActual<typeof import('fs')>('fs');
        const locked = write('mod.info', 'id=old_mod\n');
        write('a.lua', 'old_mod\n');
        vi.mocked(fs.openSync).mockImplementation(((p: any, ...rest: any[]) => {
            if (p === locked) {
                throw Object.assign(
                    new Error('EBUSY: resource busy or locked, open'),
                    { code: 'EBUSY' },
                );
            }
            return actual.openSync(p, ...rest);
        }) as any);

        expect(yielded()).toEqual(['a.lua']);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
            `Could not read '${locked}' (EBUSY: resource busy or locked, open); it is left unchanged.`,
        );
    });

    it('counts a file whose multi-byte character is cut at the 8 KB boundary as text', () => {
        // The two bytes of 'é' straddle offset 8192, the end of the sniffed head.
        write('a-cut.txt', 'a'.repeat(8191) + '\u00e9 old_mod\n');
        write('b-plain.txt', '(old_mod)\n');
        write('c-invalid.txt', Buffer.from('ok old_mod \xff', 'latin1'));

        expect(yielded()).toEqual(['a-cut.txt', 'b-plain.txt']);
    });
});

describe.skipIf(process.platform !== 'win32' || !probeJunctionSupport())(
    'a junction inside the mod folder',
    () => {
        it('is never followed, and its target keeps its files', () => {
            const outside = path.join(sandbox, 'outside');
            fs.mkdirSync(outside);
            fs.writeFileSync(
                path.join(outside, 'old_mod.txt'),
                'owned by old_mod\n',
            );
            fs.symlinkSync(outside, path.join(modRoot, 'linked'), 'junction');
            write('mod.info', 'id=old_mod\n');

            expect(yielded()).toEqual(['mod.info']);

            expect(fs.readdirSync(outside)).toEqual(['old_mod.txt']);
            expect(
                fs.readFileSync(path.join(outside, 'old_mod.txt'), 'utf8'),
            ).toBe('owned by old_mod\n');
        });
    },
);

describe('rewriteModIdTokensInFile on the real filesystem', () => {
    it('each rewritten file goes through a temp file and leaves no .tmp', async () => {
        const actual = await vi.importActual<typeof import('fs')>('fs');
        const file = write(
            'mod.info',
            '\uFEFFid=old_mod\r\nurl=https://github.com/who/old_mod\r\n',
        );
        let atRename: { temp?: string; target: string } | undefined;
        vi.mocked(fs.renameSync).mockImplementationOnce((from, to) => {
            atRename = {
                temp: fs.existsSync(from)
                    ? fs.readFileSync(from, 'utf8')
                    : undefined,
                target: fs.readFileSync(to, 'utf8'),
            };
            actual.renameSync(from, to);
        });

        expect(rewriteModIdTokensInFile(file, 'old_mod', 'new_mod')).toBe(true);

        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(fs.renameSync).toHaveBeenCalledWith(`${file}.tmp`, file);
        expect(atRename).toEqual({
            temp: '\uFEFFid=new_mod\r\nurl=https://github.com/who/old_mod\r\n',
            target: '\uFEFFid=old_mod\r\nurl=https://github.com/who/old_mod\r\n',
        });
        expect(fs.readFileSync(file)).toEqual(
            Buffer.from(
                '\uFEFFid=new_mod\r\nurl=https://github.com/who/old_mod\r\n',
            ),
        );
        expect(fs.readdirSync(path.dirname(file))).toEqual(['mod.info']);
    });

    it('leaves a file without a whole-token occurrence untouched', () => {
        const bytes = Buffer.from(
            'id=old_module\nmy_old_mod = 1\nurl=https://github.com/who/old_mod\n',
        );
        const file = write('mod.info', bytes);
        const mtime = fs.statSync(file).mtimeMs;

        expect(rewriteModIdTokensInFile(file, 'old_mod', 'new_mod')).toBe(
            false,
        );

        expect(fs.readFileSync(file)).toEqual(bytes);
        expect(fs.statSync(file).mtimeMs).toBe(mtime);
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(fs.readdirSync(path.dirname(file))).toEqual(['mod.info']);
    });

    it('falls back to a direct write when the rename is refused, and leaves no .tmp', () => {
        const file = write('mod.info', 'id=old_mod\n');
        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(
                new Error('EPERM: operation not permitted, rename'),
                { code: 'EPERM' },
            );
        });

        expect(rewriteModIdTokensInFile(file, 'old_mod', 'new_mod')).toBe(true);

        expect(fs.readFileSync(file, 'utf8')).toBe('id=new_mod\n');
        expect(fs.readdirSync(path.dirname(file))).toEqual(['mod.info']);
    });
});
