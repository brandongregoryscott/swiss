import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import { compact } from "lodash-es";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import type { Pick } from "./pick.tsx";
import { isExternalFailure, UserError } from "../dist/shared/errors.js";
import { Text } from "../dist/shared/text.js";
import { Reviewers } from "../dist/topics/hunk/reviewers.js";

export function registerAskReviewers(
    hunk: HunkExtensionAPI,
    store: ReviewStore,
    pick: Pick,
    // Where their progress shows.
    pane: string
) {
    let isAsking = false;

    hunk.registerCommand(
        { id: "ask-reviewers", key: "A", title: "Ask reviewers" },
        async (context) => {
            if (isAsking) {
                return;
            }
            isAsking = true;
            try {
                await ask(context, store, pick, pane);
            } catch (error) {
                if (
                    !(error instanceof UserError) &&
                    !isExternalFailure(error)
                ) {
                    throw error;
                }
                context.notify(error.message, "error");
            } finally {
                isAsking = false;
            }
        }
    );
}

async function ask(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pick: Pick,
    pane: string
) {
    const { notify, panes } = context;
    const reviewers = await Reviewers.list();
    if (reviewers.length === 0) {
        notify(`No reviewers in ${Text.displayPath(Reviewers.directory())}`);
        return;
    }
    const reports = store.reports();
    const busy = new Set([
        ...store.requestedReviewers(),
        ...reports
            .filter(({ status }) => status === "running")
            .map(({ reviewer }) => reviewer),
    ]);
    const candidates = reviewers.filter(({ name }) => !busy.has(name));
    if (candidates.length === 0) {
        notify("Every reviewer is already running");
        return;
    }
    const headSha = store.pullRequest()?.headSha;
    const picked = await pick(context, {
        candidates,
        confirm: "run",
        label: ({ description, name }) => {
            const report = reports.find(({ reviewer }) => reviewer === name);
            const history =
                report?.headSha == null
                    ? null
                    : report.headSha === headSha
                      ? "already reviewed this version"
                      : "reviewed before the latest commits";
            return `${name}  ${compact([description, history]).join("; ")}`;
        },
        ticked: [],
        title: "Ask reviewers",
    });
    if (picked == null) {
        return;
    }
    if (picked.length === 0) {
        notify("No reviewers were picked", "warning");
        return;
    }
    store.requestReviewers(picked.map(({ name }) => name));
    panes.open(pane);
    notify(`Asked ${picked.map(({ name }) => name).join(", ")}`);
}
