import type { GitHubRepo } from "../../shared/git/github.js";

type PullRequestRef = {
    number: number;
    repo: GitHubRepo;
    repoName: string;
};

class PullRequestRefs {
    static parse(text: string): null | Partial<PullRequestRef> {
        const number = /^#?(\d+)$/.exec(text);
        if (number != null) {
            return { number: Number(number[1]) };
        }
        const named = /^([\w.-]+)#(\d+)$/.exec(text);
        if (named != null) {
            return { number: Number(named[2]), repoName: named[1]! };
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
}

export { PullRequestRefs };
