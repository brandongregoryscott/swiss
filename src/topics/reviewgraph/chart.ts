import { max, isEmpty } from "lodash-es";
import type { Style } from "../../shared/text.js";
import type { PersonStats, ReviewPair } from "./review-graph.js";
import { BarChart } from "../../shared/bar-chart.js";
import { Text } from "../../shared/text.js";

type ChartOptions = {
    style: (style: Style, text: string) => string;
    width: number;
};

const MIN_BAR_WIDTH = 10;

class ReviewChart {
    static pairs(pairs: ReviewPair[], options: ChartOptions): string[] {
        return barTable(
            ["REVIEWER", "AUTHOR", "PRS"],
            pairs.map((pair) => [
                pair.reviewer,
                pair.author,
                Text.number(pair.pullRequests),
            ]),
            pairs.map((pair) => pair.pullRequests),
            options
        );
    }

    static people(people: PersonStats[], options: ChartOptions): string[] {
        return barTable(
            ["PERSON", "REVIEWED", "REQUESTED", "AUTHORED", "RECEIVED"],
            people.map((person) => [
                person.login,
                Text.number(person.reviewed),
                Text.number(person.requested),
                Text.number(person.authored),
                Text.number(person.received),
            ]),
            people.map((person) => person.reviewed),
            options
        );
    }
}

function barTable(
    header: string[],
    rows: string[][],
    values: number[],
    options: ChartOptions
): string[] {
    const [headerLine, ...lines] = Text.table(
        [header, ...rows].map((row) => [...row, ""])
    );
    const barWidth = Math.max(
        options.width - headerLine!.length - 1,
        MIN_BAR_WIDTH
    );
    const most = max(values) ?? 0;
    return [
        options.style("bold", headerLine!.trimEnd()),
        ...lines.map((line, index) => {
            const bar = BarChart.bar(values[index]!, most, barWidth);
            return isEmpty(bar)
                ? line.trimEnd()
                : line + options.style("cyan", bar);
        }),
    ];
}

export type { ChartOptions };
export { ReviewChart };
