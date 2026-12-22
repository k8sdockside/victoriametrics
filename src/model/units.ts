// Numbers written for a person -- the same way the built-in Prometheus plugin
// writes them, digit for digit from 0.1 up, so a figure on one page can be held up against
// the same figure on the other.

export type Tone = 'ok' | 'warn' | 'error' | 'info' | '';

export function compact(v: number): string {
    const a = Math.abs(v);
    if (a >= 1e9) return `${(v / 1e9).toFixed(a >= 1e10 ? 0 : 1)}G`;
    if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
    if (a >= 1e4) return `${Math.round(v / 1e3)}k`;
    if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
    if (a >= 10 || v === Math.round(v)) return String(Math.round(v));
    // Two digits that mean something: a slow query a minute is 0.017/s, and an
    // axis of 0.005 steps must not read 0.01, 0.01, 0.01.
    if (a < 0.1) return String(Number(v.toPrecision(2)));
    return v.toFixed(a >= 1 ? 1 : 2);
}

export function size(v: number): string {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
    let i = 0;
    while (Math.abs(v) >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
    }
    return `${i === 0 ? Math.round(v) : v.toFixed(Math.abs(v) >= 100 ? 0 : 1)} ${units[i]}`;
}

export function fmt(v: number | null | undefined, unit: string): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    switch (unit) {
        case 'bytes':
            return size(v);
        case 'bytes/s':
            return `${size(v)}/s`;
        case 'percent':
            return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
        case 'ops/s':
            return `${compact(v)}/s`;
        case 'seconds':
            return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(1)} s`;
        default:
            return compact(v);
    }
}

export function duration(seconds: number): string {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`;
    return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`;
}

/** A long stretch, roughly: a forecast does not deserve minutes. */
export function roughly(seconds: number): string {
    const days = seconds / 86400;
    if (days < 2) return `${Math.max(1, Math.round(seconds / 3600))} hours`;
    if (days < 60) return `${Math.round(days)} days`;
    if (days < 730) return `${Math.round(days / 30.4)} months`;
    return days < 3650 ? `${Math.round(days / 365)} years` : 'over 10 years';
}

/** A part of a whole, 0-100, and 0 rather than NaN for an empty whole. */
export function percent(part: number, whole: number): number {
    if (!(whole > 0)) return 0;
    return Math.max(0, Math.min(100, (part / whole) * 100));
}

export function plural(n: number, word: string, many = `${word}s`): string {
    return `${n} ${n === 1 ? word : many}`;
}

/**
 * A retentionPeriod as people say it. VictoriaMetrics reads a bare number as
 * months, which is worth spelling out: `retentionPeriod: "14"` is not 14 days.
 */
export function retention(value: string | number | undefined): string {
    if (value === undefined || value === '') return '1 month (the default)';
    const m = /^(\d+(?:\.\d+)?)\s*([hdwyM]?)$/.exec(String(value).trim());
    if (!m) return String(value);
    const n = Number(m[1]);
    const unit = { h: 'hour', d: 'day', w: 'week', y: 'year', M: 'month', '': 'month' }[m[2] ?? ''] ?? 'month';
    return plural(n, unit);
}
