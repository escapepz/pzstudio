import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'path';
import { version } from '../../packages/cli/package.json';
import { RealEnvWorkspace } from '../helpers/real-env';

describe('real env: parser pure-invocation contract', () => {
    let workspace: RealEnvWorkspace;

    beforeEach(() => {
        workspace = new RealEnvWorkspace();
    });

    afterEach(async () => {
        await workspace.cleanup();
    });

    function expectPureInvocationSideEffects(): void {
        expect(workspace.exists('.pzstudio', 'home')).toBe(true);
        expect(workspace.exists('.pzstudio/config.json', 'home')).toBe(true);
        expect(workspace.exists('.pzstudio/.template-legacy', 'home')).toBe(
            false,
        );
    }

    it('root --help is pure: help on stdout, exit 0, silent config scaffold', async () => {
        const result = await workspace.run(['--help']);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('Available commands:');
        expect(result.stderr).toBe('');
        expectPureInvocationSideEffects();
    });

    it('per-command --help is pure and works outside a project', async () => {
        const result = await workspace.run(['build', '--help']);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('pzstudio build');
        expect(result.stderr).toBe('');
        expectPureInvocationSideEffects();
    });

    it('--version is pure: version on stdout, exit 0, silent config scaffold', async () => {
        const result = await workspace.run(['--version']);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain(`v${version}`);
        expectPureInvocationSideEffects();
    });

    it('help/version output carries no ANSI control bytes when piped', async () => {
        const help = await workspace.run(['--help']);
        const ver = await workspace.run(['--version']);
        expect(help.stdout).not.toContain('\u001b');
        expect(ver.stdout).not.toContain('\u001b');
    });

    it('unknown command is a usage error (exit 2) with no side effects', async () => {
        const result = await workspace.run(['watxh']);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain('Unknown command [watxh]');
        expectPureInvocationSideEffects();
    });

    it('unknown flag is a usage error (exit 2) with no side effects', async () => {
        const result = await workspace.run(['build', '--wat']);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain('--wat');
        expectPureInvocationSideEffects();
    });

    it('valued option does not become a positional (Q1)', async () => {
        const result = await workspace.run(['help', '--transport', 'fetch']);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('Available commands:');
        expect(result.stderr).toBe('');
        expectPureInvocationSideEffects();
    });

    it('global flag before the command parses cleanly (Q2)', async () => {
        const result = await workspace.run(['--transport', 'fetch', 'help']);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('Available commands:');
        expect(result.stderr).toBe('');
        expectPureInvocationSideEffects();
    });

    it('a valid command may still create the store (control case)', async () => {
        const result = await workspace.run(['migrate']);
        expect(result.exitCode).toBe(0);
        expect(workspace.exists('.pzstudio', 'home')).toBe(true);
    });

    it('a malformed config stays silent on pure invocations', async () => {
        const config = path.join('.pzstudio', 'config.json');
        workspace.writeHome(config, '{ torn');

        const versionResult = await workspace.run(['--version']);
        const helpResult = await workspace.run(['--help']);

        expect(versionResult.exitCode).toBe(0);
        expect(versionResult.stderr).toBe('');
        expect(helpResult.exitCode).toBe(0);
        expect(helpResult.stderr).toBe('');
        expect(workspace.read(config, 'home')).toBe('{ torn');
    });
});
