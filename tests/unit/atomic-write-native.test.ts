import fs from 'fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { atomicWriteJson } from '../../packages/cli/src/lib/helper';

// The real filesystem, except renameSync. The writer imports it by name, so
// a spy on the real fs object never reaches it; here the named export and
// the default export share one mock that forwards to the real rename.
vi.mock('fs', async () => {
    const actual = await vi.importActual<typeof import('fs')>('fs');
    const mocks = { renameSync: vi.fn(actual.renameSync) };
    return {
        ...actual,
        ...mocks,
        default: { ...actual.default, ...mocks },
    };
});

const cleanupDirs: string[] = [];

afterEach(() => {
    // The refusal of a case is spent by then; forward to the real rename again.
    vi.mocked(fs.renameSync).mockReset();
    for (const dir of cleanupDirs) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    cleanupDirs.length = 0;
});

describe('atomicWriteJson on the real filesystem', () => {
    it('replaces an existing file, leaves no .tmp, and falls back to a direct write when the rename is refused', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-atomic-write-'));
        cleanupDirs.push(root);
        const target = path.join(root, 'project.json');
        const oldContent = JSON.stringify({ title: 'old' }, null, 4);
        fs.writeFileSync(target, oldContent);

        // The writer swallows every error from renameSync, so what the
        // refused rename saw is recorded here and asserted below.
        let targetAtRename: string | null | undefined;
        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            targetAtRename = fs.existsSync(target)
                ? fs.readFileSync(target, 'utf8')
                : null;
            throw Object.assign(
                new Error('EBUSY: resource busy or locked, rename'),
                { code: 'EBUSY' },
            );
        });

        atomicWriteJson(target, { title: 'new' });

        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(fs.renameSync).toHaveBeenCalledWith(`${target}.tmp`, target);
        expect(targetAtRename).toBe(oldContent);

        expect(fs.readFileSync(target, 'utf8')).toBe(
            JSON.stringify({ title: 'new' }, null, 4),
        );
        expect(fs.existsSync(target)).toBe(true);
        expect(fs.existsSync(`${target}.tmp`)).toBe(false);
    });
});
