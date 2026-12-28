import { isEmpty } from "lodash-es";
import path from "node:path";
import type { OrgConfig } from "../../shared/config/org-config.js";
import type {
    GitHubRepo,
    PullRequestDetails,
} from "../../shared/git/github.js";
import type { LocalBranch } from "./local-branch.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { UserError } from "../../shared/errors.js";
import { Files } from "../../shared/files.js";
import { Git } from "../../shared/git/git.js";
import { GitHub } from "../../shared/git/github.js";
import { LocalBranches } from "./local-branch.js";
import { PullRequestRefs } from "./pull-request-ref.js";

// What a review is of.
type ReviewTarget =
    | { branch: LocalBranch; kind: "branch" }
    | { kind: "pullRequest"; pullRequest: PullRequestDetails; viewer: string };

type ResolvedTarget = {
    // Work of yours that the diff leaves out.
    notice: null | string;
    repo: GitHubRepo;
    root: null | string;
    target: ReviewTarget;
};

type ResolveOptions = {
    // What to compare the branch with. Null for its pull request, or origin's default branch.
    base: null | string;
    cwd: string;
    // Review the branch in the clone, even if it has a pull request.
    isLocal: boolean;
    org: null | OrgConfig;
    text: string | undefined;
};

class ReviewTargets {
    static async resolve(options: ResolveOptions): Promise<ResolvedTarget> {
        const { base, cwd, text } = options;
        // A pull request already has a base.
        const isLocal = options.isLocal || base != null;
        const ref =
            isLocal || text == null ? null : PullRequestRefs.parse(text);
        if (ref?.number != null) {
            const { repo, root } = await repoOf(ref, options);
            const target = await pullRequestTarget(repo, ref.number);
            return { notice: null, repo, root, target };
        }

        const { repo, root } = await cloneAt(cwd);
        const branch =
            text ?? (await Git.run(root, "branch", "--show-current"));
        if (isEmpty(branch)) {
            throw new UserError(
                "This checkout isn't on a branch; give the pull request or branch to review"
            );
        }
        const pullRequest = isLocal
            ? null
            : await GitHub.findPullRequest(repo, branch);
        if (pullRequest != null) {
            const target = await pullRequestTarget(repo, pullRequest.number);
            const head = await LocalBranches.head(root, branch);
            const isSame = head == null || head === target.pullRequest.headSha;
            return {
                notice: isSame
                    ? null
                    : `Your ${branch} isn't on the same commit as #${pullRequest.number}, which is what this reviews. Use --local to review yours`,
                repo,
                root,
                target,
            };
        }

        const local = await LocalBranches.find(root, branch, base);
        if (local == null) {
            throw new UserError(
                isLocal
                    ? `There's no branch called ${branch} here`
                    : `${branch} isn't a pull request or a branch here; give a branch, or a pull request's number, URL, repo#number or owner/repo#number`
            );
        }
        const { changedFiles } = local;
        return {
            notice:
                changedFiles === 0
                    ? null
                    : `This reviews what's committed on ${branch}, not its ${changedFiles} uncommitted ${changedFiles === 1 ? "file" : "files"}`,
            repo,
            root,
            target: { branch: local, kind: "branch" },
        };
    }
}

async function cloneAt(
    cwd: string
): Promise<{ repo: GitHubRepo; root: string }> {
    const root = await Git.repoRoot(cwd);
    const repo = root == null ? null : await Git.originRepo(root);
    if (root == null || repo == null) {
        throw new UserError(
            "Run this in a clone of the repo, or give the pull request's URL or repo#number"
        );
    }
    return { repo, root };
}

async function namedRepo(
    name: string,
    org: null | OrgConfig
): Promise<{ repo: GitHubRepo; root: null | string }> {
    const directory = path.join(
        Files.expandHome(org?.rootDir ?? OrgConfigSection.DEFAULTS.rootDir),
        name
    );
    const root = (await Files.isDirectory(directory))
        ? await Git.repoRoot(directory)
        : null;
    const repo = root == null ? null : await Git.originRepo(root);
    if (repo != null) {
        return { repo, root };
    }
    if (org == null) {
        throw new UserError(
            `There's no clone of ${name} at ${directory}; give the pull request's URL or owner/repo#number`
        );
    }
    return {
        repo: { host: org.scmHost, name, owner: org.name },
        root: null,
    };
}

async function pullRequestTarget(
    repo: GitHubRepo,
    number: number
): Promise<Extract<ReviewTarget, { kind: "pullRequest" }>> {
    const [pullRequest, viewer] = await Promise.all([
        GitHub.pullRequestDetails(repo, number),
        GitHub.viewer(repo.host),
    ]);
    return { kind: "pullRequest", pullRequest, viewer };
}

async function repoOf(
    ref: NonNullable<ReturnType<typeof PullRequestRefs.parse>>,
    options: ResolveOptions
): Promise<{ repo: GitHubRepo; root: null | string }> {
    if (ref.repo != null) {
        return { repo: ref.repo, root: null };
    }
    return ref.repoName == null
        ? cloneAt(options.cwd)
        : namedRepo(ref.repoName, options.org);
}

export type { ReviewTarget };
export { ReviewTargets };
