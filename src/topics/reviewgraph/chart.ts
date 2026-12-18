import { max, isEmpty } from "lodash-es";
import type { Style } from "../../shared/text.js";
import type { PersonStats, ReviewPair } from "./review-graph.js";
import { BarChart } from "../../shared/bar-chart.js";
import { Text } from "../../shared/text.js";

type BarColumn = {
    header: (width: number) => string;
    row: (index: number, width: number) => string;
};

type ChartOptions = {
    style: (style: Style, text: string) => string;
    width: number;
};

const MIN_BAR_WIDTH = 10;
const AXIS = "│";
const AUTHORED_LABEL = "AUTHORED";
const AUTHORED_STYLE: Style = "magenta";
const REVIEWED_LABEL = "REVIEWED";
const REVIEWED_STYLE: Style = "cyan";

class ReviewChart {
    static pairs(pairs: ReviewPair[], options: ChartOptions): string[] {
        const most = max(pairs.map((pair) => pair.pullRequests)) ?? 0;
        return barTable(
            ["REVIEWER", "AUTHOR", "PRS"],
            pairs.map((pair) => [
                pair.reviewer,
                pair.author,
                Text.number(pair.pullRequests),
            ]),
            options,
            {
                header: () => "",
                row: (index, width) =>
                    colored(
                        "cyan",
                        BarChart.bar(pairs[index]!.pullRequests, most, width),
                        options
                    ),
            }
        );
    }

    static people(people: PersonStats[], options: ChartOptions): string[] {
        const most =
            max(
                people.flatMap((person) => [person.authored, person.reviewed])
            ) ?? 0;
        return barTable(
            ["PERSON", "REVIEWED", "REQUESTED", "AUTHORED", "RECEIVED"],
            people.map((person) => [
                person.login,
                Text.number(person.reviewed),
                Text.number(person.requested),
                Text.number(person.authored),
                Text.number(person.received),
            ]),
            options,
            {
                header: (width) => {
                    const side = sideWidth(width);
                    return (
                        options.style(
                            AUTHORED_STYLE,
                            AUTHORED_LABEL.padStart(side)
                        ) +
                        " " +
                        options.style(REVIEWED_STYLE, REVIEWED_LABEL)
                    );
                },
                row: (index, width) => {
                    const side = sideWidth(width);
                    const person = people[index]!;
                    const authored = BarChart.reversedBar(
                        person.authored,
                        most,
                        side
                    );
                    return (
                        " ".repeat(side - authored.length) +
                        colored(AUTHORED_STYLE, authored, options) +
                        options.style("dim", AXIS) +
                        colored(
                            REVIEWED_STYLE,
                            BarChart.bar(person.reviewed, most, side),
                            options
                        )
                    );
                },
            }
        );
    }
}

function barTable(
    header: string[],
    rows: string[][],
    options: ChartOptions,
    bar: BarColumn
): string[] {
    const [headerLine, ...lines] = Text.table(
        [header, ...rows].map((row) => [...row, ""])
    );
    const barWidth = Math.max(
        options.width - headerLine!.length - 1,
        MIN_BAR_WIDTH
    );
    const barHeader = bar.header(barWidth);
    return [
        isEmpty(barHeader)
            ? options.style("bold", headerLine!.trimEnd())
            : options.style("bold", headerLine!) + barHeader,
        ...lines.map((line, index) => {
            const barText = bar.row(index, barWidth);
            return isEmpty(barText) ? line.trimEnd() : line + barText;
        }),
    ];
}

function sideWidth(barWidth: number): number {
    return Math.max(
        Math.floor((barWidth - AXIS.length) / 2),
        AUTHORED_LABEL.length,
        REVIEWED_LABEL.length
    );
}

function colored(style: Style, text: string, options: ChartOptions): string {
    return isEmpty(text) ? "" : options.style(style, text);
}

export type { ChartOptions };
export { ReviewChart };
