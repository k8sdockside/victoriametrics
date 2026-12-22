// A squarified treemap: rectangles whose area is their value, kept as close
// to square as the data allows (Bruls, Huizing & van Wijk, 2000). Squares
// are what make one volume comparable with its neighbour by eye; the naive
// slice-and-dice layout turns the long tail into hairlines.

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface Tile<T> extends Rect {
    item: T;
    value: number;
}

function worst(row: number[], side: number): number {
    const sum = row.reduce((a, b) => a + b, 0);
    if (sum <= 0 || side <= 0) return Infinity;
    const max = Math.max(...row);
    const min = Math.min(...row);
    const s2 = side * side;
    const sum2 = sum * sum;
    return Math.max((s2 * max) / sum2, sum2 / (s2 * min));
}

export function treemap<T>(items: T[], value: (item: T) => number, box: Rect): Tile<T>[] {
    const entries = items
        .map((item) => ({ item, value: Math.max(0, value(item)) }))
        .filter((e) => e.value > 0)
        .sort((a, b) => b.value - a.value);
    const total = entries.reduce((n, e) => n + e.value, 0);
    if (total === 0 || box.w <= 0 || box.h <= 0) return [];

    const scale = (box.w * box.h) / total;
    const areas = entries.map((e) => e.value * scale);
    const out: Tile<T>[] = [];
    let free: Rect = { ...box };
    let i = 0;

    while (i < areas.length) {
        const side = Math.min(free.w, free.h);
        const row: number[] = [areas[i] ?? 0];
        let j = i + 1;
        while (j < areas.length && worst([...row, areas[j] ?? 0], side) <= worst(row, side)) {
            row.push(areas[j] ?? 0);
            j++;
        }
        const sum = row.reduce((a, b) => a + b, 0);
        const horizontal = free.w >= free.h; // lay the row down the short side
        const thickness = sum / side;
        let offset = 0;
        row.forEach((area, k) => {
            const length = area / thickness;
            const entry = entries[i + k];
            if (!entry) return;
            out.push(
                horizontal
                    ? { x: free.x, y: free.y + offset, w: thickness, h: length, item: entry.item, value: entry.value }
                    : { x: free.x + offset, y: free.y, w: length, h: thickness, item: entry.item, value: entry.value },
            );
            offset += length;
        });
        free = horizontal ? { x: free.x + thickness, y: free.y, w: free.w - thickness, h: free.h } : { x: free.x, y: free.y + thickness, w: free.w, h: free.h - thickness };
        i = j;
    }
    return out;
}
