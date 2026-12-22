// A stand-in for the app's bridge, for `npm run preview`: the cluster in
// src/fixtures.ts, `openView` moves between the preview pages, and anything
// the app would open says so in a toast instead.

import { fakeBridge, single } from '../src/fixtures.js';

const { theme } = (window as unknown as { __preview: { page: string; theme: string } }).__preview;

function toast(text: string): void {
    const node = document.createElement('div');
    node.textContent = text;
    node.style.cssText = 'position:fixed;bottom:16px;right:16px;background:#111827;color:#fff;padding:8px 12px;border-radius:8px;font:12px system-ui;z-index:99';
    document.body.append(node);
    setTimeout(() => node.remove(), 2200);
}

(window as unknown as { k8sdockside: unknown }).k8sdockside = fakeBridge(single, { theme, say: toast, go: (view) => (location.href = `${view}.${theme}.html`) });
