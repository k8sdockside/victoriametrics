// A graph with its heading: what it measures, what it reads now, and the line.

import { PROM, VM, answered, chartOf, latest, latestBy, latestMax, type Panel } from '../model/series.js';
import { fmt } from '../model/units.js';
import { fromPrometheus, timeChart } from './charts.js';
import { el } from './dom.js';
import { nothing } from './parts.js';

export interface GraphOptions {
    title?: string;
    stacked?: boolean;
    height?: number;
    /** What the headline number is: the sum of the series, or the highest. */
    now?: 'sum' | 'max' | 'none';
    /** Leaves out series, by name. */
    keep?: (name: string) => boolean;
    name?: (series: string) => string;
}

export function graph(panel: Panel, id: string, opts: GraphOptions = {}): HTMLElement {
    const chart = chartOf(panel, id);
    const unit = chart?.unit ?? '';
    const both = latestBy(panel, id);
    // The headline adds up what is drawn, so a series left out is left out of it too.
    const drawn = [...both].filter(([name]) => opts.keep?.(name) ?? true).map(([, v]) => v);
    const versus = both.has(VM) || both.has(PROM);
    const now = opts.now === 'none' ? null : versus ? latest(panel, id, VM) : opts.now === 'max' ? latestMax(panel, id) : opts.keep ? (drawn.length ? drawn.reduce((a, b) => a + b, 0) : null) : latest(panel, id);
    const head = el(
        'div',
        { class: 'metric-head' },
        el('span', { class: 'metric-title' }, opts.title ?? chart?.label ?? id),
        now === null ? null : el('span', { class: 'metric-now' }, unit === '' ? now.toFixed(2) : fmt(now, unit)),
    );
    const box = el('article', { class: 'metric' }, head, chart?.description ? el('p', { class: 'metric-desc' }, chart.description) : null);
    if (!chart) {
        box.append(el('div', { class: 'chart-empty' }, panel ? 'No answer.' : 'Reading…'));
        return box;
    }
    const kept = opts.keep ? { ...chart, series: chart.series.filter((s) => opts.keep?.(s.name)) } : chart;
    const { times, series } = fromPrometheus(kept, opts.name);
    box.append(timeChart({ times, series, unit, stacked: opts.stacked ?? false, height: opts.height ?? 170, empty: chart.error || 'No samples in this range.' }));
    return box;
}

export function graphs(...cards: HTMLElement[]): HTMLElement {
    // Three or six in rows of three, rather than four and a half-empty row.
    return el('div', { class: `metrics${cards.length % 3 === 0 ? ' metrics-3' : ''}` }, ...cards);
}

/**
 * Why there are no graphs, or null when there are. The two reasons need
 * different things done about them, so they are never worded the same way.
 */
export function noGraphs(panel: Panel, error: string | undefined): HTMLElement | null {
    if (!panel) return error ? nothing(`The graphs could not be read: ${error}`, 'alert') : null;
    if (answered(panel)) return null;
    return nothing(panel.source.error ? `The app could not look for a metrics source: ${panel.source.error}` : 'No metrics source was found, so there are no graphs. Set one under this cluster’s settings in the sidebar.', 'alert');
}

/**
 * Said when the graphs come from somewhere that has never seen VictoriaMetrics'
 * own metrics -- the app prefers a Prometheus when a cluster has both, and
 * empty graphs beside a healthy install would otherwise look like a fault.
 */
export function wrongSource(panel: Panel): HTMLElement | null {
    if (!answered(panel) || latest(panel, 'samples-ingested', VM) !== null || latest(panel, 'head-series', VM) !== null) return null;
    return nothing(
        `The graphs are read from ${panel?.source.describe}, which holds no metrics about VictoriaMetrics itself. If that is not your VictoriaMetrics, choose it under Metrics in this cluster’s settings in the sidebar. If it is, have vmagent scrape the VictoriaMetrics components.`,
        'alert',
    );
}
