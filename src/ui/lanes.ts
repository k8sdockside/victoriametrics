// The alert timeline: a lane per alert, shaded while it was pending and filled
// while it fired. Laid out as the built-in Prometheus plugin lays out its own.

import { ALWAYS_ON, lanes, nowOf, severityTone, stepOf, type Lane, type Panel, type Run } from '../model/series.js';
import { duration } from '../model/units.js';
import { responsive, timeLabel } from './charts.js';
import { el, svgEl } from './dom.js';
import { rangeLabel } from './page.js';
import { dot, nothing } from './parts.js';

const MAX_LANES = 16;
const ROW = 24;
const TOP = 22;

const clock = (t: number, minutes: number) => timeLabel(t * 1000, minutes * 60_000);

export function timeline(panel: Panel): HTMLElement {
    const minutes = panel?.range ?? 360;
    const all = lanes(panel).filter((l) => !ALWAYS_ON.has(l.alertname) && (l.firing.length || l.pending.length));
    if (!all.length) return nothing(`Nothing has been pending or firing in the last ${rangeLabel(minutes)}.`, 'check');
    const shown = all.slice(0, MAX_LANES);
    const host = el('div');
    responsive(host, (width) => {
        const labels = Math.min(250, Math.round(width * 0.28));
        const H = TOP + shown.length * ROW + 4;
        const t1 = nowOf(panel);
        const t0 = t1 - minutes * 60;
        const step = stepOf(panel);
        const x = (t: number) => labels + Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) * (width - labels - 10);
        const root = svgEl('svg', { width, height: H, class: 'lanes-svg', role: 'img', 'aria-label': `Alerts pending and firing over the last ${rangeLabel(minutes)}` });
        const tick = minutes <= 60 ? 600 : minutes <= 360 ? 3600 : minutes <= 1440 ? 10800 : 86400;
        for (let t = Math.ceil(t0 / tick) * tick; t <= t1; t += tick) {
            // The last label ends at the edge instead of being cut by it.
            const edge = x(t) > width - 30;
            root.append(svgEl('line', { x1: x(t), x2: x(t), y1: TOP - 4, y2: H, class: 'gridline' }), svgEl('text', { x: edge ? width - 2 : x(t), y: 12, class: 'tick', 'text-anchor': edge ? 'end' : 'middle' }, clock(t, minutes)));
        }
        shown.forEach((lane, i) => {
            const y = TOP + i * ROW;
            const tone = severityTone(lane.severity);
            if (i % 2) root.append(svgEl('rect', { x: 0, y, width, height: ROW, class: 'stripe' }));
            const name = `${lane.alertname}${lane.namespace ? ` · ${lane.namespace}` : ''}`;
            const max = Math.floor((labels - 26) / 6.4);
            const label = svgEl('text', { x: 18, y: y + ROW / 2 + 4, class: 'lane-label' }, name.length > max ? `${name.slice(0, max - 1)}…` : name);
            label.append(svgEl('title', {}, `${name}${lane.severity ? ` · ${lane.severity}` : ''}`));
            root.append(svgEl('circle', { cx: 8, cy: y + ROW / 2, r: 3.5, class: `lane-dot t-${lane.state ? tone : 'none'}` }), label);
            const draw = (run: Run, cls: string, what: string) => {
                const from = x(run.start);
                const bar = svgEl('rect', { x: from, y: y + 5, width: Math.max(3, x(run.end + step) - from), height: ROW - 10, rx: 3, class: `run ${cls}` });
                bar.append(svgEl('title', {}, `${lane.alertname} ${what} ${clock(run.start, 0)}–${clock(run.end, 0)} (${duration(run.end - run.start + step)})`));
                root.append(bar);
            };
            for (const run of lane.pending) draw(run, `waiting t-${tone}`, 'pending');
            for (const run of lane.firing) draw(run, `t-${tone}`, 'firing');
        });
        root.append(svgEl('line', { x1: x(t1), x2: x(t1), y1: TOP - 4, y2: H, class: 'now' }));
        return root;
    });
    const key = (tone: string, text: string) => el('li', {}, dot(tone), text);
    return el('div', {}, host, el('ul', { class: 'chart-legend' }, key('error', 'critical'), key('warn', 'warning'), key('info', 'info'), el('li', { class: 'faint' }, 'paler: pending'), all.length > MAX_LANES ? el('li', { class: 'faint' }, `+ ${all.length - MAX_LANES} more alerts`) : null));
}

/** Alerts that are active now and mean something. */
export function activeNow(panel: Panel): Lane[] {
    return lanes(panel).filter((l) => l.state && !ALWAYS_ON.has(l.alertname));
}
