// Small DOM helpers.
//
// The rule these exist to enforce: cluster data goes on the page as text,
// never as HTML. el(), button(), replace(), byId() and svg() come from the
// SDK; svg() is the only one that takes markup, and it is only ever handed
// the constants in icons.ts. Label values and scrape errors are
// whatever a target chose to send, and `el` puts them on the page as text.

export { el, button, replace, byId, svg } from '@k8sdockside/plugin-sdk/dom';

/** An SVG element, with attributes. SVG needs its own namespace. */
export function svgEl(tag: string, attrs: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElement {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    for (const child of children) node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    return node;
}
