/**
 * The one entry parser of the CLI's ignore consumers — the scaffold filter
 * and the rename walk — so the two cannot drift apart.
 */
export function parseIgnoreEntries(content: string): string[] | null {
    const lines = content
        .split(/\r?\n/)
        .map((line: string) =>
            line.trim().replace(/\\/g, '/').replace(/\/+$/, ''),
        )
        .filter((line: string) => line && !line.startsWith('#'));
    return lines.length > 0 ? lines : null;
}
