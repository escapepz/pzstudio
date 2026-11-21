import { describe, it, expect, afterEach } from 'vitest';
import path from 'path';
import { updateCmd } from '../../packages/cli/src/lib/commands/update';
import { setTemplateTransport } from '../../packages/cli/src/lib/transport';
import { getConfigDir } from '../../packages/cli/src/lib/templateManager';
import { setInvocationOptions } from '../../packages/cli/src/lib/args';
import { setCliIO, type CliIO } from '../../packages/cli/src/lib/parser';
import type { TemplateTransport } from '@pzstudio/platform';

// d24-F4: on an offline machine every category's cache refresh fails to
// reach the remote and resolution falls back to the bundled legacy
// templates. The envelope must not claim state 'updated' (nothing was
// refreshed) and the human lines must agree with the envelope. Exit 0 is
// kept: the offline fallback is a designed outcome.
function offlineTransport(): TemplateTransport {
    return {
        name: 'git',
        isCacheValid: () => false,
        refresh: () => false,
        download: () => {
            throw new Error(
                "git clone failed (exit 128). fatal: unable to access 'https://github.com/escapepz/pzstudio-template-project.git': Could not resolve host",
            );
        },
    };
}

function captureIO(): { stdout: string[]; stderr: string[] } {
    const captured = { stdout: [] as string[], stderr: [] as string[] };
    const sink: CliIO = {
        stdout: (t) => captured.stdout.push(t),
        stderr: (t) => captured.stderr.push(t),
    };
    setCliIO(sink);
    return captured;
}

afterEach(() => {
    setTemplateTransport(undefined);
    setInvocationOptions(undefined);
    setCliIO(undefined);
});

describe('update — honest offline per-category states (d24-F4)', () => {
    it('update --json: every offline category reports legacy-fallback in the envelope, exit 0 kept', async () => {
        setTemplateTransport(offlineTransport());
        setInvocationOptions({ json: true });
        const captured = captureIO();

        await expect(updateCmd()).resolves.toBeUndefined();

        const envelope = JSON.parse(captured.stdout.join('').trim());
        expect(envelope.schemaVersion).toBe(1);
        expect(envelope.command).toBe('update');
        expect(envelope.result.categories).toHaveLength(4);
        for (const entry of envelope.result.categories) {
            expect(entry.state).toBe('legacy-fallback');
            expect(entry.path).toContain(
                path.join(getConfigDir(), '.template-legacy'),
            );
        }
        expect(['up-to-date', 'skipped', 'refreshed']).toContain(
            envelope.result.legacy.state,
        );
    });

    it('human stderr lines agree with the envelope: no refreshed-successfully claim while offline', async () => {
        setTemplateTransport(offlineTransport());
        setInvocationOptions({ json: true });
        const captured = captureIO();

        await updateCmd();

        const stderr = captured.stderr.join('');
        expect(stderr).toContain('fell back to legacy at:');
        expect(stderr).not.toContain('templates updated at');
        expect(stderr).not.toContain(
            'All template caches refreshed successfully!',
        );
        expect(stderr).toContain('fell back to the bundled legacy templates');
    });

    it('the all-updated online run keeps the success summary line', async () => {
        setTemplateTransport(offlineTransport());
        setInvocationOptions({});
        // Simulate online: caches resolve straight from the (valid) cache
        // dir, so every category reports 'updated'.
        const onlineTransport: TemplateTransport = {
            name: 'git',
            isCacheValid: (dir) => dir.includes('templates'),
            refresh: () => true,
            download: () => {},
        };
        setTemplateTransport(onlineTransport);
        const captured = captureIO();

        await updateCmd();

        const stderr = captured.stderr.join('');
        expect(stderr).toContain('All template caches refreshed successfully!');
        expect(stderr).toContain('templates updated at');
    });
});
