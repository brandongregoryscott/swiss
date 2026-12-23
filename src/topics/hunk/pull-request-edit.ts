import { difference, intersection, isEmpty } from "lodash-es";
import type {
    GitHubRepo,
    PullRequestDetails,
} from "../../shared/git/github.js";
import { UserError } from "../../shared/errors.js";
import { GitHub } from "../../shared/git/github.js";

type PullRequestEdit = {
    addLabels: string[];
    find: string;
    removeLabels: string[];
    replace: string;
};

type ApplyEditOptions = {
    edit: PullRequestEdit;
    labels: string[];
    pullRequest: PullRequestDetails;
    repo: GitHubRepo;
    viewer: string;
};

class PullRequestEdits {
    static async apply(options: ApplyEditOptions): Promise<void> {
        const { edit, labels, pullRequest, repo, viewer } = options;
        if (pullRequest.author !== viewer) {
            throw new UserError(
                `Left #${pullRequest.number} as it is, since ${pullRequest.author} opened it`
            );
        }
        if (!isEmpty(edit.replace)) {
            const body = await GitHub.pullRequestBody(repo, pullRequest.number);
            await GitHub.editPullRequestBody(
                repo,
                pullRequest.number,
                PullRequestEdits.edited(body, edit)
            );
        }
        const wanted = intersection(edit.addLabels, labels);
        const add = difference(wanted, pullRequest.labels);
        const remove = difference(
            intersection(edit.removeLabels, pullRequest.labels),
            wanted
        );
        if (!isEmpty(add) || !isEmpty(remove)) {
            await GitHub.editPullRequestLabels(repo, pullRequest.number, {
                add,
                remove,
            });
        }
    }

    static edited(
        body: string,
        edit: Pick<PullRequestEdit, "find" | "replace">
    ): string {
        const usesCrlf = body.includes("\r\n");
        const text = body.replaceAll("\r\n", "\n");
        const find = edit.find.replaceAll("\r\n", "\n");
        const result = isEmpty(find.trim())
            ? `${text.trimEnd()}\n\n${edit.replace}`.trimStart()
            : replaceOnce(text, find, edit.replace);
        return usesCrlf ? result.replaceAll("\n", "\r\n") : result;
    }
}

function replaceOnce(text: string, find: string, replace: string): string {
    const parts = text.split(find);
    if (parts.length !== 2) {
        throw new UserError(
            `Left the description as it is, since the text to replace is in it ${parts.length - 1} times`
        );
    }
    return parts.join(replace);
}

export type { PullRequestEdit };
export { PullRequestEdits };
