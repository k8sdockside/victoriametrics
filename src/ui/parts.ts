// The pieces the pages are drawn from.
//
// Colour is always a class, never a value: `c-N` is the app's --chart-N+1
// (an entity: an engine, a job, a metric), `t-ok|warn|error|info` is a state. The
// theme tokens behind both are rewritten by the SDK on a theme switch, so
// nothing here needs to listen for one.

import { percent, type Tone } from '../model/units.js';
import { el, replace, svg, svgEl } from './dom.js';
import { ICONS, type IconName } from './icons.js';

export function icon(name: IconName, className = 'ico'): SVGElement {
    return svg(ICONS[name], className);
}

export function dot(tone: Tone | string): HTMLElement {
    return el('span', { class: `dot t-${tone || 'none'}`, 'aria-hidden': 'true' });
}

export function swatch(color: number): HTMLElement {
    return el('span', { class: `swatch c-${color}`, 'aria-hidden': 'true' });
}

/** A small coloured label. The word is always there, so colour is never the only signal. */
export function pill(text: string, tone: Tone | string = '', title = ''): HTMLElement {
    return el('span', { class: `pill t-${tone || 'none'}`, ...(title ? { title } : {}) }, text);
}

/**
 * Makes a row behave like a button: clickable, focusable, and answering the
 * keys a button answers.
 */
export function clickable<T extends Element>(node: T, onPick: () => void, label = ''): T {
    node.classList.add('pick');
    node.setAttribute('role', 'button');
    node.setAttribute('tabindex', '0');
    if (label) node.setAttribute('aria-label', label);
    node.addEventListener('click', onPick);
    node.addEventListener('keydown', (event) => {
        const key = (event as KeyboardEvent).key;
        if (key === 'Enter' || key === ' ') {
            event.preventDefault();
            onPick();
        }
    });
    return node;
}

export function open(ref: K8sDockside.ObjectRef | null): void {
    if (ref) void k8sdockside.open(ref);
}

/** A button drawn as the name of the thing it opens. */
export function openName(label: string, ref: K8sDockside.ObjectRef | null, className = 'link-name'): HTMLElement {
    if (!ref) return el('span', { class: className }, label);
    const node = el('button', { type: 'button', class: className, title: `Open ${label}` }, label);
    node.addEventListener('click', (e) => {
        e.stopPropagation();
        void k8sdockside.open(ref);
    });
    return node;
}

/** The page's own heading: the mark, a title, a sentence, and room for controls. */
export function heading(title: string, note: string, ...extra: (Node | null)[]): HTMLElement {
    return el(
        'header',
        { class: 'page-head' },
        el('img', { class: 'mark', src: 'logo.svg', alt: '', width: 30, height: 30 }),
        el('div', { class: 'page-title' }, el('h1', {}, title), note ? el('p', { class: 'note' }, note) : null),
        el('div', { class: 'spacer' }),
        ...extra,
    );
}

/** A KPI tile: an icon, a big number, a label, a note, and an optional drawing under it. */
export function stat(opts: { icon: IconName; label: string; value: string; note?: string; tone?: Tone; color?: number; extra?: Node | null; onPick?: () => void }): HTMLElement {
    const tile = el(
        'div',
        { class: `stat${opts.color !== undefined ? ` c-${opts.color}` : ''}` },
        el('div', { class: 'stat-top' }, el('span', { class: 'stat-icon' }, icon(opts.icon)), el('span', { class: 'stat-label' }, opts.label)),
        el('div', { class: `stat-value${opts.tone ? ` tone-${opts.tone}` : ''}` }, opts.value),
        opts.note ? el('div', { class: 'stat-note' }, opts.note) : null,
        opts.extra ?? null,
    );
    if (opts.onPick) clickable(tile, opts.onPick, opts.label);
    return tile;
}

/** A card with a title, an optional sentence, controls on the right, and a body. */
export function card(title: string, note: string, body: (Node | null)[], options: { actions?: (Node | null)[]; className?: string; icon?: IconName } = {}): HTMLElement {
    return el(
        'section',
        { class: `card ${options.className ?? ''}`.trim() },
        el(
            'div',
            { class: 'card-head' },
            el('div', { class: 'card-titles' }, el('h2', {}, options.icon ? icon(options.icon, 'ico h2-ico') : null, title), note ? el('p', { class: 'note' }, note) : null),
            options.actions ? el('div', { class: 'card-actions' }, ...options.actions) : null,
        ),
        ...body,
    );
}

export function facts(pairs: [string, Node | string][]): HTMLElement {
    const list = el('dl', { class: 'facts' });
    for (const [term, value] of pairs) list.append(el('dt', {}, term), el('dd', {}, typeof value === 'string' ? value || '—' : value));
    return list;
}

export function nothing(message: string, iconName: IconName = 'info'): HTMLElement {
    return el('div', { class: 'empty' }, icon(iconName), el('span', {}, message));
}

export function loading(host: HTMLElement, message: string): void {
    replace(host, el('p', { class: 'loading' }, message));
}

/** A thin bar, 0-100. Width is the value; the tone says whether that is fine. */
export function meter(value: number, tone: Tone | string = 'info', label = ''): HTMLElement {
    const bar = el('div', { class: 'meter', role: 'progressbar', 'aria-valuenow': Math.round(value), 'aria-valuemin': 0, 'aria-valuemax': 100, ...(label ? { 'aria-label': label } : {}) });
    const fill = el('span', { class: `meter-fill t-${tone || 'none'}` });
    fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
    bar.append(fill);
    return bar;
}

export interface Part {
    label: string;
    value: number;
    color?: number;
    tone?: Tone;
    title?: string;
}

/** A stacked bar with a 2px gap between parts, each with a tooltip. */
export function segments(parts: Part[], whole = parts.reduce((n, p) => n + p.value, 0), className = 'seg'): HTMLElement {
    const bar = el('div', { class: className });
    for (const part of parts) {
        if (part.value <= 0) continue;
        const piece = el('span', { class: `seg-part ${part.color !== undefined ? `c-${part.color}` : `t-${part.tone || 'none'}`}`, title: part.title ?? part.label });
        piece.style.flexBasis = `${percent(part.value, whole)}%`;
        bar.append(piece);
    }
    return bar;
}

/**
 * A donut: one arc per part, a total in the middle, a legend with counts
 * beside it. The legend carries every number, so the arcs are never the only
 * way to read the split.
 */
export function donut(parts: Part[], options: { centre: string; unit: string; format?: (n: number) => string; onPick?: (label: string) => void; size?: number } = { centre: '', unit: '' }): HTMLElement {
    const total = parts.reduce((n, p) => n + p.value, 0);
    const R = 52;
    const STROKE = 14;
    const C = 2 * Math.PI * R;
    const gap = parts.filter((p) => p.value > 0).length > 1 ? 2.5 : 0;
    const drawing = svgEl('svg', { viewBox: '0 0 128 128', class: 'donut-svg', role: 'img', 'aria-label': `${options.centre} ${options.unit}` });
    drawing.append(svgEl('circle', { cx: 64, cy: 64, r: R, class: 'donut-track', fill: 'none', 'stroke-width': STROKE }));
    let offset = 0;
    for (const part of parts) {
        if (part.value <= 0 || total <= 0) continue;
        const fraction = part.value / total;
        const length = Math.max(0.5, fraction * C - gap);
        const arc = svgEl('circle', {
            cx: 64,
            cy: 64,
            r: R,
            fill: 'none',
            'stroke-width': STROKE,
            class: `donut-arc ${part.color !== undefined ? `c-${part.color}` : `t-${part.tone || 'none'}`}`,
            'stroke-dasharray': `${length.toFixed(2)} ${C.toFixed(2)}`,
            'stroke-dashoffset': `${(-offset * C).toFixed(2)}`,
            transform: 'rotate(-90 64 64)',
        });
        arc.append(svgEl('title', {}, `${part.label}: ${options.format ? options.format(part.value) : part.value}`));
        drawing.append(arc);
        offset += fraction;
    }
    const legend = el('ul', { class: 'legend' });
    for (const part of parts) {
        const row = el(
            'li',
            { class: part.value === 0 ? 'legend-row zero' : 'legend-row' },
            part.color !== undefined ? swatch(part.color) : dot(part.tone ?? ''),
            el('span', { class: 'legend-label' }, part.label),
            el('span', { class: 'legend-count' }, options.format ? options.format(part.value) : String(part.value)),
            el('span', { class: 'legend-share' }, total > 0 ? `${Math.round((part.value / total) * 100)}%` : ''),
        );
        if (options.onPick && part.value > 0) clickable(row, () => options.onPick?.(part.label));
        legend.append(row);
    }
    return el(
        'div',
        { class: 'donut' },
        el('div', { class: 'donut-holder' }, drawing, el('div', { class: 'donut-centre' }, el('span', { class: 'donut-total' }, options.centre), el('span', { class: 'donut-unit' }, options.unit))),
        legend,
    );
}

/** A radial gauge, 0-100, for "how many of these are fine". */
export function gauge(value: number, tone: Tone, label: string, sub: string): HTMLElement {
    const R = 40;
    const C = Math.PI * R; // a half circle
    const v = Math.max(0, Math.min(100, value));
    const drawing = svgEl('svg', { viewBox: '0 0 100 58', class: 'gauge-svg', 'aria-hidden': 'true' });
    drawing.append(svgEl('path', { d: 'M10 50 A40 40 0 0 1 90 50', class: 'gauge-track', fill: 'none', 'stroke-width': 9, 'stroke-linecap': 'round' }));
    if (v > 0) {
        drawing.append(
            svgEl('path', {
                d: 'M10 50 A40 40 0 0 1 90 50',
                class: `gauge-arc t-${tone || 'none'}`,
                fill: 'none',
                'stroke-width': 9,
                'stroke-linecap': 'round',
                'stroke-dasharray': `${((v / 100) * C).toFixed(2)} ${C.toFixed(2)}`,
            }),
        );
    }
    return el('div', { class: 'gauge', role: 'img', 'aria-label': `${label}: ${sub}` }, drawing, el('div', { class: 'gauge-value' }, label), el('div', { class: 'gauge-sub' }, sub));
}

/** A segmented control: a row of mutually exclusive buttons. */
export function segmented<T extends string>(options: { value: T; label: string }[], current: T, onPick: (value: T) => void, aria = ''): HTMLElement {
    const group = el('div', { class: 'segmented', role: 'radiogroup', ...(aria ? { 'aria-label': aria } : {}) });
    for (const option of options) {
        const b = el('button', { type: 'button', class: option.value === current ? 'on' : '', role: 'radio', 'aria-checked': option.value === current ? 'true' : 'false' }, option.label);
        b.addEventListener('click', () => {
            for (const other of group.querySelectorAll('button')) {
                other.classList.remove('on');
                other.setAttribute('aria-checked', 'false');
            }
            b.classList.add('on');
            b.setAttribute('aria-checked', 'true');
            onPick(option.value);
        });
        group.append(b);
    }
    return group;
}

/** A horizontal bar list: label, bar, value. Bars share one scale so they compare. */
export function barList(rows: { label: string; value: number; color?: number; tone?: Tone; note?: string; onPick?: () => void; parts?: Part[] }[], format: (n: number) => string): HTMLElement {
    const max = Math.max(1, ...rows.map((r) => r.value));
    const list = el('ul', { class: 'bars' });
    for (const row of rows) {
        const track = el('div', { class: 'bar-track' });
        if (row.parts && row.parts.length > 0) {
            const inner = segments(row.parts, row.value, 'seg bar-seg');
            inner.style.width = `${percent(row.value, max)}%`;
            track.append(inner);
        } else {
            const fill = el('span', { class: `bar-fill ${row.color !== undefined ? `c-${row.color}` : `t-${row.tone || 'info'}`}` });
            fill.style.width = `${Math.max(row.value > 0 ? 1 : 0, percent(row.value, max))}%`;
            track.append(fill);
        }
        const item = el(
            'li',
            { class: 'bar-row' },
            el('span', { class: 'bar-label' }, row.color !== undefined ? swatch(row.color) : null, el('span', { class: 'bar-name' }, row.label), row.note ? el('span', { class: 'bar-note' }, row.note) : null),
            track,
            el('span', { class: 'bar-value' }, format(row.value)),
        );
        if (row.onPick) clickable(item, row.onPick, row.label);
        list.append(item);
    }
    return list;
}

export { el, replace };
