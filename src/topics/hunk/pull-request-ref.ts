import { isEmpty } from "lodash-es";
import type { GitHubRepo } from "../../shared/git/github.js";
import { UserError } from "../../shared/errors.js";
import { Git } from "../../shared/git/git.js";
import { GitHub } from "../../shared/git/github.js";

type PullRequestRef = {
    number: number;
    repo: GitHubRepo;
};

class PullRequestRefs {
    static async current(cwd: string): Promise<PullRequestRef> {
        const repo = await originOf(cwd);
        const branch = await Git.run(cwd, "branch", "--show-current");
        const pullRequest = isEmpty(branch)
            ? null
            : await GitHub.findPullRequest(repo, branch);
        if (pullRequest == null) {
            throw new UserError(
                `${isEmpty(branch) ? "This checkout isn't on a branch" : `${branch} has no pull request`}; give the pull request to review`
            );
        }
        return { number: pullRequest.number, repo };
    }

    static parse(text: string): null | Partial<PullRequestRef> {
        const number = /^#?(\d+)$/.exec(text);
        if (number != null) {
            return { number: Number(number[1]) };
        }
        const short = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(text);
        if (short != null) {
            const [, owner, name, id] = short;
            return {
                number: Number(id),
                repo: { host: "github.com", name: name!, owner: owner! },
            };
        }
        const url =
            /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(
                text
            );
        if (url != null) {
            const [, host, owner, name, id] = url;
            return {
                number: Number(id),
                repo: { host: host!, name: name!, owner: owner! },
            };
        }
        return null;
    }

    static async resolve(
        text: string | undefined,
        cwd: string
    ): Promise<PullRequestRef> {
        if (text == null) {
            return PullRequestRefs.current(cwd);
        }
        const { number, repo } = PullRequestRefs.parse(text) ?? {};
        if (number == null) {
            throw new UserError(
                `${text} isn't a pull request; give its number, URL or owner/repo#number`
            );
        }
        return { number, repo: repo ?? (await originOf(cwd)) };
    }
}

async function originOf(cwd: string): Promise<GitHubRepo> {
    const root = await Git.repoRoot(cwd);
    const repo = root == null ? null : await Git.originRepo(root);
    if (repo == null) {
        throw new UserError(
            "Run this in a clone of the repo, or give the pull request's URL"
        );
    }
    return repo;
}

export { PullRequestRefs };
