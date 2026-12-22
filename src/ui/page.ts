// The things every page in this plugin does the same way.
//
// A page is three reads that finish at different times -- the cluster's
// objects, the graphs, and VictoriaMetrics' own answers -- so each is polled on
// its own and the page is redrawn from whatever has arrived. A failure is a
// sentence on the page: the frame is sandboxed, and nobody can open its console.

import { CR_KINDS, SCRAPE_KINDS, componentsFrom, crd, sortComponents, type Estate, type Resource } from '../model/estate.js';
import type { Panel } from '../model/series.js';
import { byId, el, replace } from './dom.js';
import { segmented } from './parts.js';

export const RANGES = [
    { minutes: 60, label: '1h' },
    { minutes: 360, label: '6h' },
    { minutes: 1440, label: '24h' },
    { minutes: 10080, label: '7d' },
];

export function rangeLabel(minutes: number): string {
    return RANGES.find((r) => r.minutes === minutes)?.label ?? `${Math.round(minutes / 60)}h`;
}

export function message(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** Runs `body` now and `ms` after each run ends; waits while the window is hidden. */
export function every(ms: number, body: () => Promise<void>): void {
    const run = async () => {
        if (document.visibilityState === 'hidden') {
            document.addEventListener('visibilitychange', () => void run(), { once: true });
            return;
        }
        await body().catch(() => undefined);
        setTimeout(() => void run(), ms);
    };
    void run();
}

/** Reads the workloads, and the operator's objects where it is installed. */
export async function readEstate(want: readonly string[] = [...CR_KINDS]): Promise<Estate> {
    const workloads = ['deployments', 'statefulsets', 'daemonsets'];
    const [services, lists, objects] = await Promise.all([
        // Not optional: without services there is nothing to say, and an error
        // beats a page claiming VictoriaMetrics is not here.
        k8sdockside.list({ kind: 'services' }),
        Promise.all(workloads.map(async (kind) => componentsFrom(kind, await k8sdockside.list({ kind }).catch(() => [])))),
        Promise.all(want.map(async (plural) => [plural, await k8sdockside.list<Resource>({ kind: crd(plural) }).catch(() => null)] as const)),
    ]);
    const resources: Estate['resources'] = {};
    for (const [plural, items] of objects) if (items) resources[plural] = items;
    return { components: sortComponents(lists.flat()), resources, services };
}

export const ALL_KINDS = [...CR_KINDS, ...SCRAPE_KINDS, 'vmrules'];

export interface State {
    ctx: K8sDockside.Context;
    estate: Estate | null;
    panel: Panel;
    minutes: number;
    /** Why the last read of something failed, by what it was. */
    errors: Map<string, string>;
    draw: () => void;
}

/**
 * Starts a page: polls the objects and the graphs, and calls `draw` when
 * either changes. `extra` is the page's own read,
 * polled with the objects; it answers with a signature, and the page is only
 * redrawn when that changed.
 */
export function start(opts: { kinds?: readonly string[]; draw: (state: State, body: HTMLElement) => void; head: (state: State, controls: HTMLElement) => HTMLElement; extra?: (state: State) => Promise<string> }): void {
    const body = byId('body');
    void (async () => {
        let ctx: K8sDockside.Context;
        try {
            ctx = await k8sdockside.ready();
        } catch (err) {
            replace(body, failure(message(err)));
            return;
        }
        let shown = '';
        const state: State = { ctx, estate: null, panel: null, minutes: 360, errors: new Map(), draw: () => undefined };
        const kept = await k8sdockside.storage?.get<number>('range').catch(() => null);
        if (RANGES.some((r) => r.minutes === kept)) state.minutes = kept as number;

        const loadPanel = async () => {
            const minutes = state.minutes;
            try {
                const panel = await k8sdockside.charts({ minutes });
                // The range changed while this was on its way: a newer answer is coming.
                if (minutes !== state.minutes) return;
                state.panel = panel;
                state.errors.delete('graphs');
            } catch (err) {
                state.errors.set('graphs', message(err));
            }
            state.draw();
        };
        const controls = segmented(
            RANGES.map((r) => ({ value: String(r.minutes), label: r.label })),
            String(state.minutes),
            (value) => {
                state.minutes = Number(value);
                void k8sdockside.storage?.set('range', state.minutes).catch(() => undefined);
                void loadPanel();
            },
            'Time range of the graphs',
        );
        state.draw = () => {
            try {
                replace(byId('head'), opts.head(state, controls));
                if (!state.estate) {
                    const why = state.errors.get('cluster');
                    if (why) replace(body, failure(why));
                    return;
                }
                // A redraw puts the reader back where they were, and is skipped
                // while they are reading a value off a graph.
                if (shown && body.querySelector('.tip:not([hidden])')) return;
                const at = window.scrollY;
                const focused = document.activeElement;
                opts.draw(state, body);
                shown = 'yes';
                window.scrollTo(0, at);
                // A field the page kept and put back is still the one being typed in.
                if (focused instanceof HTMLElement && focused !== document.activeElement && body.contains(focused)) focused.focus();
            } catch (err) {
                replace(body, failure(message(err)));
            }
        };
        state.draw();

        // Redrawn only when something changed, so a page left open sits still.
        let drawn = '';
        let own = '';
        const settle = () => {
            const now = `${signature(state)}|${own}`;
            if (now === drawn) return;
            drawn = now;
            state.draw();
        };
        every(20_000, async () => {
            try {
                state.estate = await readEstate(opts.kinds);
                state.errors.delete('cluster');
            } catch (err) {
                state.errors.set('cluster', message(err));
            }
            settle();
            if (opts.extra && state.estate) {
                own = await opts.extra(state);
                settle();
            }
        });
        every(45_000, loadPanel);
        // The colours in the graphs are tokens and follow by themselves; how a
        // time is written does not.
        k8sdockside.on('datetime', () => state.draw());
    })();
}

function signature(state: State): string {
    const e = state.estate;
    const objects = Object.entries(e?.resources ?? {}).map(([k, list]) => `${k}:${(list ?? []).map((o) => `${o.metadata.uid}@${o.metadata.resourceVersion}`).join()}`);
    return JSON.stringify([e?.components, objects, [...state.errors]]);
}

export function failure(text: string): HTMLElement {
    return el('div', { class: 'failure' }, el('strong', {}, 'That did not work. '), text);
}

export function openView(id: string): void {
    void k8sdockside.openView(id).catch(() => undefined);
}
