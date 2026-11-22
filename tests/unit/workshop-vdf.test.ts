import { describe, expect, it, afterEach } from 'vitest';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { generateWorkshopVdf } from '../../packages/cli/src/lib/commands/workshop-vdf';
import {
    parseArgv,
    validateInvocation,
    CliUsageError,
    setCliIO,
} from '../../packages/cli/src/lib/parser';
import { CliError } from '../../packages/cli/src/lib/errors';
import { runCLI } from '../../packages/cli/src/lib/cli';
import { getCommand } from '../../packages/cli/src/lib/registry';
import { setLogger } from '../../packages/cli/src/lib/logger';
import { setProjectRootAnchor } from '../../packages/cli/src/lib/helper';
import '../../packages/cli/src/lib/cli';

let root: string;
let itemDir: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pz-vdf-'));
    itemDir = join(root, 'Item');
    mkdirSync(join(itemDir, 'Contents', 'mods', 'my_mod'), { recursive: true });
    writeFileSync(
        join(itemDir, 'workshop.txt'),
        'title=Item\nvisibility=unlisted\n',
    );
    writeFileSync(join(itemDir, 'description.txt'), 'A mod.\nSecond line.\n');
    writeFileSync(join(itemDir, 'preview.png'), Buffer.alloc(64, 1));
    writeFileSync(
        join(itemDir, 'Contents', 'mods', 'my_mod', 'mod.info'),
        'name=my_mod\nid=my_mod\n',
    );
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('generateWorkshopVdf', () => {
    it('golden: writes the VDF outside the item dir with absolute contentfolder + PZ footer', async () => {
        const outPath = join(root, 'Item.workshop.vdf');
        const res = await generateWorkshopVdf({ itemDir, outPath });

        expect(res.vdfPath).toBe(outPath);
        expect(existsSync(outPath)).toBe(true);
        const text = readFileSync(outPath, 'utf-8');
        expect(text.startsWith('"workshopitem"\n{\n')).toBe(true);

        const cf = /"contentfolder"\s+"([^"]+)"/
            .exec(text)![1]
            .replace(/\\\\/g, '\\');
        expect(cf).toBe(resolve(join(itemDir, 'Contents')));
        expect(cf.endsWith('\\Contents') || cf.endsWith('/Contents')).toBe(
            true,
        );

        expect(text).toContain('Workshop ID: \n');
        expect(text).toContain('Mod ID: my_mod');
        expect(text).toContain('A mod.');
        expect(text).toContain('Second line.');

        expect(res.command).toBe(
            `steamcmd +login <user> +workshop_build_item "${outPath}" +quit`,
        );
    });

    it('preview larger than 1 MB is refused with the size in the message', async () => {
        writeFileSync(
            join(itemDir, 'preview.png'),
            Buffer.alloc(1024 * 1024 + 1, 1),
        );
        await expect(
            generateWorkshopVdf({ itemDir, outPath: join(root, 'o.vdf') }),
        ).rejects.toThrow(/MB/);
    });

    it('missing title fails with guidance', async () => {
        rmSync(join(itemDir, 'workshop.txt'));
        await expect(
            generateWorkshopVdf({ itemDir, outPath: join(root, 'o.vdf') }),
        ).rejects.toThrow(/title/i);
    });

    it('schema violations list the offending field (non-ASCII title)', async () => {
        writeFileSync(join(itemDir, 'workshop.txt'), 'title=Ünïcode\n');
        await expect(
            generateWorkshopVdf({ itemDir, outPath: join(root, 'o.vdf') }),
        ).rejects.toThrow(/title/);
    });

    it('out inside contentfolder is refused (SteamCMD uploads everything under it)', async () => {
        await expect(
            generateWorkshopVdf({
                itemDir,
                outPath: join(itemDir, 'Contents', 'leak.vdf'),
            }),
        ).rejects.toThrow(/outside contentfolder/i);
    });

    it('reuses the publishedfileid from an existing out VDF', async () => {
        const outPath = join(root, 'Item.workshop.vdf');
        writeFileSync(
            outPath,
            '"workshopitem"\n{\n    "publishedfileid"  "123456"\n}\n',
        );
        const res = await generateWorkshopVdf({ itemDir, outPath });
        expect(res.publishedfileid).toBe('123456');
    });

    it('--visibility flag path: invalid value is a CliUsageError (exit 2) with the parse-stage message', async () => {
        await expect(
            generateWorkshopVdf({
                itemDir,
                outPath: join(root, 'o.vdf'),
                visibility: 'bogus',
            }),
        ).rejects.toThrow(CliUsageError);
        await expect(
            generateWorkshopVdf({
                itemDir,
                outPath: join(root, 'o.vdf'),
                visibility: 'bogus',
            }),
        ).rejects.toThrow(
            "Invalid --visibility value 'bogus' (expected one of: public, friends (friends only, friends-only), private, unlisted, or 0-3).",
        );
    });

    it('workshop.txt data path: bad visibility is a CliError (exit 1), not a usage error', async () => {
        writeFileSync(
            join(itemDir, 'workshop.txt'),
            'title=Item\nvisibility=bogus\n',
        );
        await expect(
            generateWorkshopVdf({ itemDir, outPath: join(root, 'o.vdf') }),
        ).rejects.toThrow(CliError);
        await expect(
            generateWorkshopVdf({ itemDir, outPath: join(root, 'o.vdf') }),
        ).rejects.toThrow(/unknown visibility "bogus" in workshop\.txt/);
    });

    it('the command module never spawns a process (product boundary)', () => {
        const src = readFileSync(
            resolve(
                __dirname,
                '../../packages/cli/src/lib/commands/workshop-vdf.ts',
            ),
            'utf-8',
        );
        expect(src).not.toContain('child_process');
        expect(src).not.toContain('spawn');
        expect(src).not.toContain('exec(');
        const cli = readFileSync(
            resolve(__dirname, '../../packages/cli/src/lib/cli.ts'),
            'utf-8',
        );
        expect(cli).toContain("import './commands/workshop-vdf'");
    });
});

/**
 * d22-B1/d24-B1 pin: the help text documents eight VALUE flags for
 * workshop-vdf (--item/--out/--login/--id/--appid/--title/--visibility/
 * --changenote), and both sweep personas follow it verbatim — nova day22
 * step 50 (`pzstudio workshop-vdf --item <mainItemDir>`) and wren day24
 * step 44 (`--item <devItemDir>`). With the flags declared without
 * takesValue the value lands as a positional and the parser refuses with
 * exit 2 ("too many arguments ... expected 0 but got 1"), making the
 * documented per-item workflow impossible exactly when an agent follows
 * help text. These pins cover the documented surface end to end.
 */
describe('workshop-vdf command surface (d22-B1/d24-B1)', () => {
    const VERSION_STUB = '9.9.9-test';
    const DOCUMENTED_VALUE_FLAGS = [
        'item',
        'out',
        'login',
        'id',
        'appid',
        'title',
        'visibility',
        'changenote',
    ];

    afterEach(() => {
        setLogger(undefined);
        setCliIO(undefined);
        setProjectRootAnchor(undefined);
    });

    it('registry: every documented value flag is declared takesValue', () => {
        const def = getCommand('workshop-vdf');
        expect(def).toBeDefined();
        for (const name of DOCUMENTED_VALUE_FLAGS) {
            const spec = (def!.flags ?? []).find((f) => f.name === name);
            expect(
                spec,
                `--${name} is documented in the help text`,
            ).toBeDefined();
            expect(
                spec?.takesValue,
                `--${name} must take a value (d22-B1/d24-B1)`,
            ).toBe(true);
        }
    });

    it('parse: the nova step-50 shape `workshop-vdf --item <dir>` parses with zero positionals', async () => {
        const parsed = await parseArgv(
            ['workshop-vdf', '--item', itemDir],
            VERSION_STUB,
        );
        expect(parsed.kind).toBe('invocation');
        if (parsed.kind !== 'invocation') return;
        const valid = validateInvocation(parsed.invocation);
        expect(valid.positionals).toEqual([]);
        expect(valid.options['item']).toBe(itemDir);
    });

    it('parse: the full documented value-flag surface parses (one pin per flag, zero positionals)', async () => {
        const outPath = join(root, 'Item.workshop.vdf');
        const argv = [
            'workshop-vdf',
            '--item',
            itemDir,
            '--out',
            outPath,
            '--login',
            'steamuser',
            '--id',
            '123456',
            '--appid',
            '108600',
            '--title',
            'My Item',
            '--visibility',
            'unlisted',
            '--changenote',
            'weekly build',
        ];
        const parsed = await parseArgv(argv, VERSION_STUB);
        expect(parsed.kind).toBe('invocation');
        if (parsed.kind !== 'invocation') return;
        const valid = validateInvocation(parsed.invocation);
        expect(valid.positionals).toEqual([]);
        expect(valid.options['item']).toBe(itemDir);
        expect(valid.options['out']).toBe(outPath);
        expect(valid.options['login']).toBe('steamuser');
        expect(valid.options['id']).toBe('123456');
        expect(valid.options['appid']).toBe('108600');
        expect(valid.options['title']).toBe('My Item');
        expect(valid.options['visibility']).toBe('unlisted');
        expect(valid.options['changenote']).toBe('weekly build');
    });

    it('command: pzstudio workshop-vdf --item <dir> exits 0 and writes the item VDF (day22 step-50 shape)', async () => {
        const projectPath = join(root, 'project');
        mkdirSync(join(projectPath, 'dist'), { recursive: true });
        writeFileSync(
            join(projectPath, 'project.json'),
            JSON.stringify({
                workshop: {
                    title: 'Test Project',
                    visibility: 'public',
                    tags: [],
                },
                mods: { my_mod: { name: 'My Mod', description: 'A mod.' } },
                excludes: [],
                schemaVersion: 2,
            }),
            'utf-8',
        );
        setProjectRootAnchor(projectPath);
        const infoLines: string[] = [];
        setLogger({
            log: () => {},
            info: (m: unknown) => infoLines.push(String(m)),
            warn: () => {},
            error: () => {},
            verbose: () => {},
        });
        setCliIO({ stdout: () => {}, stderr: () => {} });

        // The documented per-item invocation (nova day22 step 50 / wren
        // day24 step 44): must exit 0 and write <dist>/<Item>.workshop.vdf.
        // (--project is the embedded-mode equivalent of nova's cwd.)
        await expect(
            runCLI(
                'workshop-vdf',
                ['--item', itemDir, '--project', projectPath],
                { flags: [] },
            ),
        ).resolves.toBeUndefined();
        expect(existsSync(join(projectPath, 'dist', 'Item.workshop.vdf'))).toBe(
            true,
        );
        const infoText = infoLines.join('\n');
        expect(infoText).toContain('Wrote');
        expect(infoText).toContain('steamcmd');
    });
});
