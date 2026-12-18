import { isEmpty, max, uniq } from "lodash-es";
import type { ReviewGraphData } from "./review-graph.js";

const MIN_STROKE = 1;
const MAX_STROKE = 8;

class ReviewDiagram {
    static mermaid(graph: ReviewGraphData): string {
        if (isEmpty(graph.pairs)) {
            return "";
        }
        const logins = uniq(
            graph.pairs.flatMap((pair) => [pair.reviewer, pair.author])
        );
        const ids = new Map(logins.map((login, index) => [login, `p${index}`]));
        const stats = new Map(
            graph.people.map((person) => [person.login, person])
        );
        const busiest = max(graph.pairs.map((pair) => pair.pullRequests))!;

        const lines = ["flowchart LR"];
        for (const login of logins) {
            const person = stats.get(login);
            const counts =
                person == null
                    ? ""
                    : `<br/>reviewed ${person.reviewed} · received ${person.received}`;
            lines.push(`    ${ids.get(login)}["${login}${counts}"]`);
        }
        for (const pair of graph.pairs) {
            lines.push(
                `    ${ids.get(pair.reviewer)} -->|${pair.pullRequests}| ${ids.get(pair.author)}`
            );
        }
        for (const [index, pair] of graph.pairs.entries()) {
            lines.push(
                `    linkStyle ${index} stroke-width:${strokeWidth(pair.pullRequests, busiest)}px`
            );
        }
        return lines.join("\n");
    }
}

function strokeWidth(pullRequests: number, busiest: number): number {
    return Math.round(
        MIN_STROKE +
            ((MAX_STROKE - MIN_STROKE) * (pullRequests - 1)) /
                Math.max(busiest - 1, 1)
    );
}

export { ReviewDiagram };
