import { chunk, compact, first, isArray, last, orderBy } from "lodash-es";
import { CommandError, Exec } from "../exec.js";

type OrgRepo = {
    defaultBranch: null | string;
    isArchived: boolean;
    isFork: boolean;
    name: string;
    sshUrl: string;
    url: string;
};

type OwnedRepo = {
    description: string;
    isArchived: boolean;
    isFork: boolean;
    isPrivate: boolean;
    name: string;
    nameWithOwner: string;
    pushedAt: string;
};

// A repo on GitHub, or a GitHub Enterprise host.
type GitHubRepo = {
    host: string;
    name: string;
    owner: string;
};

type GhRestRepo = {
    archived: boolean;
    default_branch: null | string;
    fork: boolean;
    html_url: string;
    name: string;
    ssh_url: string;
};

type GitHubUser = {
    isBot: boolean;
    login: string;
};

type PullRequestSummary = {
    author: GitHubUser;
    createdAt: string;
    number: number;
    repo: string;
    updatedAt: string;
    url: string;
};

// A pull request opened from a branch, as gh pr list prints it.
type BranchPullRequest = {
    isCrossRepository: boolean;
    isDraft: boolean;
    number: number;
    state: "CLOSED" | "MERGED" | "OPEN";
    url: string;
};

type NumberedPullRequest = {
    headRefName: string;
    isCrossRepository: boolean;
    number: number;
    state: "CLOSED" | "MERGED" | "OPEN";
};

type ReviewEvent =
    | { at: string; kind: "requested"; reviewer: GitHubUser }
    | { at: string; kind: "reviewed"; reviewer: GitHubUser };

type RateLimitResource = "core" | "search";

type RateLimit = {
    remaining: number;
    reset: Date;
};

type GhRestUser = {
    login: string;
    type: string;
};

type GhSearchPage = {
    items: Array<{
        created_at: string;
        html_url: string;
        number: number;
        repository_url: string;
        updated_at: string;
        user: GhRestUser | null;
    }>;
};

type GhTimelineEvent = {
    created_at?: string;
    event: string;
    requested_reviewer?: GhRestUser | null;
    submitted_at?: null | string;
    user?: GhRestUser | null;
};

type CommitSummary = {
    sha: string;
    subject: string;
};

type Comparison = {
    commits: CommitSummary[];
    earliestDate: null | string;
};

type CommitsTouchingOptions = {
    directory: string;
    head: string;
    repo: GitHubRepo;
    since: string;
};

type CompareOptions = {
    base: string;
    head: string;
    repo: GitHubRepo;
};

type PullRequestOptions = {
    base: string;
    bodyFile: string;
    draft: boolean;
    head: string;
    repo: GitHubRepo;
    title: string;
};

type GhCommitLookup = {
    data: {
        repository: null | Record<
            string,
            { author?: { user: { login: string } | null } | null } | null
        >;
    };
};

// Commits looked up per GraphQL request, well under GitHub's node limit.
const COMMIT_LOOKUP_BATCH = 100;

const GHOST: GitHubUser = { isBot: false, login: "ghost" };

class GitHub {
    static readonly REPO_LIST_LIMIT = 1000;

    // Archives a repo given as OWNER/NAME, making it read-only.
    static async archiveRepo(nameWithOwner: string): Promise<void> {
        await Exec.run("gh", ["repo", "archive", nameWithOwner, "--yes"]);
    }

    // The GitHub login each commit's author is linked to, for the commits GitHub has and whose
    // author email belongs to an account. Commits that were never pushed are left out.
    static async commitAuthorLogins(
        repo: GitHubRepo,
        shas: string[]
    ): Promise<Map<string, string>> {
        const logins = new Map<string, string>();
        for (const batch of chunk(shas, COMMIT_LOOKUP_BATCH)) {
            const fields = batch
                .map(
                    (sha, index) =>
                        `c${index}: object(oid: "${sha}") { ... on Commit { author { user { login } } } }`
                )
                .join("\n");
            const output = await Exec.run(
                "gh",
                [
                    "api",
                    "graphql",
                    "-f",
                    `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
                    "-f",
                    `owner=${repo.owner}`,
                    "-f",
                    `name=${repo.name}`,
                ],
                { env: { GH_HOST: repo.host } }
            );
            const response = JSON.parse(output) as GhCommitLookup;
            for (const [index, sha] of batch.entries()) {
                const login =
                    response.data.repository?.[`c${index}`]?.author?.user
                        ?.login;
                if (login != null) {
                    logins.set(sha, login);
                }
            }
        }
        return logins;
    }

    static async commitsTouching(
        options: CommitsTouchingOptions
    ): Promise<Set<string>> {
        const { directory, head, repo, since } = options;
        const query = new URLSearchParams({
            path: directory,
            per_page: "100",
            sha: head,
            since,
        });
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                `repos/${repo.owner}/${repo.name}/commits?${query.toString()}`,
                "--jq",
                ".[].sha",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return new Set(compact(output.split("\n")));
    }

    static async compareCommits(options: CompareOptions): Promise<Comparison> {
        const { base, head, repo } = options;
        const output = await Exec.run(
            "gh",
            [
                "api",
                `repos/${repo.owner}/${repo.name}/compare/${base}...${head}`,
                "--jq",
                '{commits: [.commits[] | {sha, subject: (.commit.message | split("\\n")[0])}], earliestDate: ([.commits[].commit.committer.date] | min)}',
            ],
            { env: { GH_HOST: repo.host } }
        );
        return JSON.parse(output) as Comparison;
    }

    static async countOrgPullRequests(
        org: string,
        scmHost: string,
        updated: string
    ): Promise<number> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                `search/issues?${pullRequestQuery(org, updated, 1)}`,
                "--jq",
                ".total_count",
            ],
            { env: { GH_HOST: scmHost } }
        );
        return Number(output);
    }

    static async createPullRequest(
        options: PullRequestOptions
    ): Promise<string> {
        const { repo } = options;
        return Exec.run(
            "gh",
            [
                "pr",
                "create",
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--base",
                options.base,
                "--head",
                options.head,
                "--title",
                options.title,
                "--body-file",
                options.bodyFile,
                "--assignee",
                "@me",
                ...(options.draft ? ["--draft"] : []),
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    // The pull request from branch in repo itself, not a fork, or null when there's none.
    static async findPullRequest(
        repo: GitHubRepo,
        branch: string
    ): Promise<BranchPullRequest | null> {
        const output = await Exec.run(
            "gh",
            [
                "pr",
                "list",
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--head",
                branch,
                "--state",
                "all",
                "--json",
                "isCrossRepository,isDraft,number,state,url",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parseBranchPullRequest(output);
    }

    static isRateLimited(error: unknown): boolean {
        return (
            error instanceof CommandError && /rate limit/i.test(error.message)
        );
    }

    static async listOrgRepos(
        org: string,
        scmHost: string
    ): Promise<OrgRepo[]> {
        const output = await Exec.run(
            "gh",
            ["api", "--paginate", "--slurp", `orgs/${org}/repos?per_page=100`],
            { env: { GH_HOST: scmHost } }
        );
        return GitHub.parseOrgRepos(output);
    }

    // The repos an account or org owns, or the signed-in account's when no owner is given.
    static async listOwnedRepos(owner?: string): Promise<OwnedRepo[]> {
        const output = await Exec.run("gh", [
            "repo",
            "list",
            ...(owner == null ? [] : [owner]),
            "--limit",
            String(GitHub.REPO_LIST_LIMIT),
            "--json",
            "name,nameWithOwner,description,isArchived,isFork,isPrivate,pushedAt",
        ]);
        return JSON.parse(output) as OwnedRepo[];
    }

    // The open pull request in gh pr list's output, or else the newest, leaving out ones from
    // forks that happen to use the same branch name.
    static parseBranchPullRequest(output: string): BranchPullRequest | null {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed)) {
            throw new CommandError(
                "gh pr list didn't return a list of pull requests; is gh up to date?"
            );
        }
        const pullRequests = orderBy(
            (parsed as BranchPullRequest[]).filter(
                (pullRequest) => !pullRequest.isCrossRepository
            ),
            (pullRequest) => pullRequest.number,
            "desc"
        );
        return (
            pullRequests.find((pullRequest) => pullRequest.state === "OPEN") ??
            first(pullRequests) ??
            null
        );
    }

    // The repos in gh api's slurped pages of GET /orgs/{org}/repos.
    static parseOrgRepos(output: string): OrgRepo[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed) || !parsed.every(isArray)) {
            throw new CommandError(
                "gh api didn't return pages of repos; is gh up to date?"
            );
        }
        return (parsed as GhRestRepo[][]).flat().map((repo) => ({
            defaultBranch: repo.default_branch,
            isArchived: repo.archived,
            isFork: repo.fork,
            name: repo.name,
            sshUrl: repo.ssh_url,
            url: repo.html_url,
        }));
    }

    static parsePullRequestSearch(output: string): PullRequestSummary[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed)) {
            throw new CommandError(
                "gh api didn't return pages of search results; is gh up to date?"
            );
        }
        return (parsed as GhSearchPage[]).flatMap((page) =>
            page.items.map((item) => ({
                author: toUser(item.user) ?? GHOST,
                createdAt: item.created_at,
                number: item.number,
                repo: last(item.repository_url.split("/"))!,
                updatedAt: item.updated_at,
                url: item.html_url,
            }))
        );
    }

    static parseReviewEvents(output: string): ReviewEvent[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed) || !parsed.every(isArray)) {
            throw new CommandError(
                "gh api didn't return pages of timeline events; is gh up to date?"
            );
        }
        return (parsed as GhTimelineEvent[][])
            .flat()
            .flatMap((event): ReviewEvent[] => {
                if (event.event === "reviewed") {
                    const reviewer = toUser(event.user);
                    return reviewer == null || event.submitted_at == null
                        ? []
                        : [
                              {
                                  at: event.submitted_at,
                                  kind: "reviewed",
                                  reviewer,
                              },
                          ];
                }
                if (event.event === "review_requested") {
                    const reviewer = toUser(event.requested_reviewer);
                    return reviewer == null || event.created_at == null
                        ? []
                        : [
                              {
                                  at: event.created_at,
                                  kind: "requested",
                                  reviewer,
                              },
                          ];
                }
                return [];
            });
    }

    static async pullRequest(
        repo: GitHubRepo,
        number: number
    ): Promise<null | NumberedPullRequest> {
        try {
            const output = await Exec.run(
                "gh",
                [
                    "pr",
                    "view",
                    String(number),
                    "--repo",
                    `${repo.owner}/${repo.name}`,
                    "--json",
                    "headRefName,isCrossRepository,number,state",
                ],
                { env: { GH_HOST: repo.host } }
            );
            return JSON.parse(output) as NumberedPullRequest;
        } catch (error) {
            if (
                error instanceof CommandError &&
                /could not resolve to a pullrequest/i.test(error.message)
            ) {
                return null;
            }
            throw error;
        }
    }

    static async pullRequestDiff(
        repo: GitHubRepo,
        number: number
    ): Promise<string> {
        return Exec.run(
            "gh",
            [
                "pr",
                "diff",
                String(number),
                "--repo",
                `${repo.owner}/${repo.name}`,
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    static async rateLimit(
        scmHost: string,
        resource: RateLimitResource = "core"
    ): Promise<null | RateLimit> {
        try {
            const output = await Exec.run(
                "gh",
                [
                    "api",
                    "rate_limit",
                    "--jq",
                    `[.resources.${resource}.remaining, .resources.${resource}.reset] | @tsv`,
                ],
                { env: { GH_HOST: scmHost } }
            );
            const [remaining, reset] = output.split("\t").map(Number);
            return { remaining: remaining!, reset: new Date(reset! * 1000) };
        } catch (error) {
            if (error instanceof CommandError) {
                return null;
            }
            throw error;
        }
    }

    // Renames a repo given as OWNER/NAME. GitHub redirects the old name to the new one.
    static async renameRepo(
        nameWithOwner: string,
        newName: string
    ): Promise<void> {
        await Exec.run("gh", [
            "repo",
            "rename",
            newName,
            "--repo",
            nameWithOwner,
            "--yes",
        ]);
    }

    static async reviewEvents(
        repo: GitHubRepo,
        number: number
    ): Promise<ReviewEvent[]> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                "--slurp",
                `repos/${repo.owner}/${repo.name}/issues/${number}/timeline?per_page=100`,
            ],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parseReviewEvents(output);
    }

    static async searchOrgPullRequests(
        org: string,
        scmHost: string,
        updated: string
    ): Promise<PullRequestSummary[]> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                "--slurp",
                `search/issues?${pullRequestQuery(org, updated, 100)}`,
            ],
            { env: { GH_HOST: scmHost } }
        );
        return GitHub.parsePullRequestSearch(output);
    }

    static async tagCommit(repo: GitHubRepo, tag: string): Promise<string> {
        const ref = encodeURIComponent(`refs/tags/${tag}`);
        return Exec.run(
            "gh",
            [
                "api",
                `repos/${repo.owner}/${repo.name}/commits/${ref}`,
                "--jq",
                ".sha",
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    static webUrl(repo: GitHubRepo): string {
        return `https://${repo.host}/${repo.owner}/${repo.name}`;
    }
}

function pullRequestQuery(
    org: string,
    updated: string,
    perPage: number
): string {
    return new URLSearchParams({
        per_page: String(perPage),
        q: `org:${org} is:pr updated:${updated}`,
    }).toString();
}

function toUser(user: GhRestUser | null | undefined): GitHubUser | null {
    return user == null
        ? null
        : { isBot: user.type === "Bot", login: user.login };
}

export type {
    BranchPullRequest,
    CommitsTouchingOptions,
    CommitSummary,
    CompareOptions,
    Comparison,
    GitHubRepo,
    GitHubUser,
    NumberedPullRequest,
    OrgRepo,
    OwnedRepo,
    PullRequestOptions,
    PullRequestSummary,
    RateLimit,
    ReviewEvent,
};
export { GitHub };
