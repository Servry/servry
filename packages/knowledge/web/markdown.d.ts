// SPDX-License-Identifier: AGPL-3.0-or-later
// Types of markdown.js (plain JavaScript, served to the browser as is), for the TypeScript tests.

export type MdNode = { type: 'text'; text: string } | { type: 'element'; tag: string; href?: string; children: MdNode[] };

export declare function safeHref(raw: string): string | null;
export declare function parseInline(src: string): MdNode[];
export declare function parseMarkdown(source: string | null | undefined): MdNode[];
export declare const ALLOWED_TAGS: Set<string>;
export declare function toDom(nodes: MdNode[], doc: { createElement(tag: string): any; createTextNode(text: string): any }): any[];
