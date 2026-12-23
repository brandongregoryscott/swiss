import { lstat, readlink, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import { nullIfMissing } from "./errors.js";

type LinkStatus = "added" | "skipped" | "unchanged" | "updated";

// Symlinks source at destination: adds it when nothing is there, leaves it when destination is
// already a real file/dir, repoints it when it's a symlink pointing somewhere else, and leaves it
// when it already points at source.
async function linkEntry(
    source: string,
    destination: string,
    type: "dir" | "file"
): Promise<LinkStatus> {
    const existing = await lstat(destination).catch(nullIfMissing);
    if (existing == null) {
        await symlink(source, destination, type);
        return "added";
    }
    if (!existing.isSymbolicLink()) {
        return "skipped";
    }
    const target = path.resolve(
        path.dirname(destination),
        await readlink(destination)
    );
    if (target === source) {
        return "unchanged";
    }
    await unlink(destination);
    await symlink(source, destination, type);
    return "updated";
}

export type { LinkStatus };
export { linkEntry };
