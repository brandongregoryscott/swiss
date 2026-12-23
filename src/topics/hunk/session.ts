import type { GitHubRepo } from "../../shared/git/github.js";
import type { Comment } from "./comments.js";
import { UserError } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { Sidecar } from "./sidecar.js";

type SessionList = {
    sessions: Array<{
        review?: { id: string; repository: string };
        sessionId: string;
    }>;
};

type SessionGet = {
    session: { sessionId: string };
};

type SessionReview = {
    review: {
        files?: Array<{ path: string }>;
    };
};

class HunkSession {
    static async applyComments(
        sessionId: string,
        comments: Comment[]
    ): Promise<string> {
        return Exec.run(
            "hunk",
            [
                "session",
                "comment",
                "apply",
                sessionId,
                "--stdin",
                "--focus",
                "--json",
            ],
            { input: JSON.stringify({ comments }) }
        );
    }

    // The live Hunk session reviewing repo's PR: a real git-backed session (`hunk diff`/
    // `hunk show`) matches by repo root, and a patch-based one (`hunk gh pr`) matches by the
    // slug and PR number `session list` reports for the launch cwd.
    static async findSessionId(
        repoPath: string,
        repo: GitHubRepo,
        prNumber: number
    ): Promise<string> {
        try {
            const raw = await Exec.run("hunk", [
                "session",
                "get",
                "--repo",
                repoPath,
                "--json",
            ]);
            return (JSON.parse(raw) as SessionGet).session.sessionId;
        } catch {
            // Fall through to session list.
        }

        const slug = Sidecar.slug(repo);
        const list = JSON.parse(
            await Exec.run("hunk", ["session", "list", "--json"])
        ) as SessionList;
        const match = list.sessions.find(
            (session) =>
                session.review?.repository === slug &&
                session.review?.id === `#${prNumber}`
        );
        if (match == null) {
            throw new UserError(
                `No live Hunk session for ${slug}#${prNumber}. Open one first: run \`hunk gh pr ${prNumber}\` from inside ${repoPath} (or \`hunk diff\`), then re-run this command.`
            );
        }
        return match.sessionId;
    }

    static async knownFiles(sessionId: string): Promise<Set<string>> {
        const raw = await Exec.run("hunk", [
            "session",
            "review",
            sessionId,
            "--json",
        ]);
        const { review } = JSON.parse(raw) as SessionReview;
        return new Set((review.files ?? []).map((file) => file.path));
    }
}

export { HunkSession };
