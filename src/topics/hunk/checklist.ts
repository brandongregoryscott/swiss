import { clamp } from "lodash-es";

type ChecklistRow<T> = {
    isCurrent: boolean;
    isTicked: boolean;
    item: T;
};

// A list to tick things in, with a cursor that stays put when you do.
class Checklist<T> {
    readonly items: T[];
    #cursor = 0;
    #ticked: Set<T>;
    #top = 0;

    constructor(items: T[], ticked: T[]) {
        this.items = items;
        this.#ticked = new Set(ticked);
    }

    get ticked(): T[] {
        return this.items.filter((item) => this.#ticked.has(item));
    }

    move(delta: number): void {
        this.#cursor = clamp(this.#cursor + delta, 0, this.items.length - 1);
    }

    // Moves to item and ticks it, or unticks it.
    pick(item: T): void {
        this.#cursor = this.items.indexOf(item);
        this.toggle();
    }

    toggle(): void {
        const item = this.items[this.#cursor]!;
        if (!this.#ticked.delete(item)) {
            this.#ticked.add(item);
        }
    }

    toggleAll(): void {
        const isAll = this.#ticked.size === this.items.length;
        this.#ticked = new Set(isAll ? [] : this.items);
    }

    // The rows that fit in height, scrolling only as far as the cursor needs.
    visible(height: number): Array<ChecklistRow<T>> {
        const lowest = Math.max(0, this.items.length - height);
        this.#top = clamp(
            this.#top,
            Math.max(0, this.#cursor - height + 1),
            Math.min(this.#cursor, lowest)
        );
        return this.items
            .slice(this.#top, this.#top + height)
            .map((item, index) => ({
                isCurrent: this.#top + index === this.#cursor,
                isTicked: this.#ticked.has(item),
                item,
            }));
    }
}

export { Checklist };
