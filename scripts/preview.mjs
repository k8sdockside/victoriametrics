// Draws every page of the plugin with no cluster and no app: the built pages
// in ui/, run in a browser against a stand-in bridge fed by src/fixtures.ts,
// in the app's real light and dark theme tokens.
//
//   npm run build && npm run preview          then open preview/index.html
//   npm run preview -- --shots                also screenshot each page (needs
//                                              a Playwright Chromium in the cache)
//
// The pages run for real -- hover the charts, sort the table, follow the
// links between views. Anything that would change the cluster shows a toast.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'preview');
const APP = path.resolve(ROOT, '../k8sdockside');
const SHOTS = process.argv.includes('--shots');

const PAGES = [
    ['overview', 'Overview', 3300],
    ['storage', 'Storage', 2300],
    ['ingestion', 'Ingestion & targets', 2600],
    ['cardinality', 'Cardinality', 2100],
    ['queries', 'Queries', 1500],
    ['alerts', 'Alerts & rules', 2000],
];

/** The app's theme tokens; a neutral stand-in when the app is not checked out beside this one. */
function themes() {
    const dir = path.join(APP, 'internal/themes/builtin');
    if (existsSync(dir)) return ['k8sdockside-light', 'k8sdockside-dark'].map((id) => JSON.parse(readFileSync(path.join(dir, `${id}.json`), 'utf8')));
    console.warn(`no app checkout at ${APP}: using stand-in theme tokens`);
    const light = { bg: '#f6f7f9', 'bg-panel': '#ffffff', 'bg-raised': '#ffffff', 'bg-hover': '#eef0f3', border: '#dde1e6', 'border-soft': '#e8ebef', text: '#1a1d21', 'text-dim': '#5c636b', 'text-faint': '#8a9199', accent: '#2a78d6', 'accent-text': '#1d5fb0', ok: '#16a34a', warn: '#d97706', error: '#dc2626', 'chart-grid': '#e8ebef' };
    const dark = { ...light, bg: '#10151c', 'bg-panel': '#161c24', 'bg-raised': '#1c232c', 'bg-hover': '#222a34', border: '#2a333e', 'border-soft': '#222a34', text: '#e6e9ed', 'text-dim': '#a3abb5', 'text-faint': '#77808a', 'accent-text': '#6aa7f0', 'chart-grid': '#222a34' };
    const charts = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#7c5cd6', '#6b7280'];
    charts.forEach((c, i) => ((light[`chart-${i + 1}`] = c), (dark[`chart-${i + 1}`] = c)));
    return [
        { base: 'light', tokens: light },
        { base: 'dark', tokens: dark },
    ];
}

const bridge = (
    await esbuild.build({ entryPoints: [path.join(ROOT, 'scripts/preview-bridge.ts')], bundle: true, write: false, format: 'iife', target: ['es2022'] })
).outputFiles[0].text;

mkdirSync(OUT, { recursive: true });
const css = readFileSync(path.join(ROOT, 'ui/vm.css'), 'utf8');
writeFileSync(path.join(OUT, 'bridge.js'), bridge);
writeFileSync(path.join(OUT, 'logo.svg'), readFileSync(path.join(ROOT, 'ui/logo.svg')));
for (const name of readdirSync(path.join(ROOT, 'ui'))) if (name.endsWith('.js')) writeFileSync(path.join(OUT, name), readFileSync(path.join(ROOT, 'ui', name)));

const written = [];
for (const theme of themes()) {
    const vars = Object.entries(theme.tokens).map(([k, v]) => `--${k}:${v}`).join(';');
    for (const [id, label, height] of PAGES) {
        const html = readFileSync(path.join(ROOT, 'src/pages', `${id}.html`), 'utf8')
            .replace('<script src="/plugin-ui/_sdk/k8sdockside.js"></script>', `<script>window.__preview=${JSON.stringify({ page: id, theme: theme.base })}</script><script src="bridge.js"></script>`)
            .replace('<link rel="stylesheet" href="vm.css" />', `<style>${css}</style>`)
            .replace('<html lang="en">', `<html lang="en" data-theme-base="${theme.base}" style="${vars}">`)
            .replace(/<title>[^<]*<\/title>/, `<title>${label} — ${theme.base}</title>`);
        const file = `${id}.${theme.base}.html`;
        writeFileSync(path.join(OUT, file), html);
        written.push([id, height, theme.base, file]);
    }
}

writeFileSync(
    path.join(OUT, 'index.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>VictoriaMetrics plugin preview</title>
<style>body{font:14px/1.6 system-ui;margin:40px auto;max-width:680px;color:#1a1d21}h1{font-size:20px}li{margin:4px 0}a{color:#0b6bcb}</style></head>
<body><h1>VictoriaMetrics plugin — preview</h1>
<p>Every page, running for real against src/fixtures.ts: an operator install of a single server, with targets down for four reasons, a rule that does not evaluate, a label with too many values, and a Prometheus beside it.</p>
<ul>${PAGES.map(([id, label]) => `<li>${label} — <a href="${id}.light.html">light</a> · <a href="${id}.dark.html">dark</a></li>`).join('')}</ul>
<p style="color:#5c636b">No app is behind these pages: opening an object shows a toast instead.</p></body></html>`,
);
console.log(`wrote ${written.length} pages to ${OUT}`);
console.log(`open ${path.join(OUT, 'index.html')}`);

if (SHOTS) {
    const cache = path.join(homedir(), 'Library/Caches/ms-playwright');
    const alt = path.join(homedir(), '.cache/ms-playwright');
    const base = existsSync(cache) ? cache : alt;
    const shell = existsSync(base) ? readdirSync(base).find((d) => d.startsWith('chromium_headless_shell')) : undefined;
    const binary = shell && ['chrome-mac-arm64', 'chrome-mac', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell-linux64', 'chrome-linux'].map((d) => path.join(base, shell, d, 'chrome-headless-shell')).find(existsSync);
    if (!binary) {
        console.error('no Playwright headless Chromium found; skipping screenshots');
        process.exit(0);
    }
    const shots = path.join(OUT, 'shots');
    mkdirSync(shots, { recursive: true });
    for (const [id, height, theme, file] of written) {
        const width = 1440;
        execFileSync(binary, ['--headless', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', `--window-size=${width},${height}`, '--virtual-time-budget=4000', `--screenshot=${path.join(shots, `${id}.${theme}.png`)}`, `file://${path.join(OUT, file)}`], { stdio: 'ignore' });
    }
    console.log(`screenshots in ${shots}`);
}
process.exit(0);
