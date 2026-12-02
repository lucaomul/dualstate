import { posix } from 'node:path';
import { parse } from 'parse5';
import type { DefaultTreeAdapterTypes as Tree } from 'parse5';
import { InputError, sourcePath } from './git.ts';
import type { ApplicationPreview } from '../../../packages/shared/src/index.ts';

const markup = new Set(('article aside b blockquote br button caption code dd details div dl dt em figcaption figure footer form h1 h2 h3 h4 h5 h6 ' +
  'header hr i input kbd label legend li main mark nav ol option p pre s samp section select small span strong sub summary sup table tbody td ' +
  'textarea tfoot th thead time tr u ul var').split(' '));
const voids = new Set(['br', 'hr', 'input']);
const discard = new Set(['script', 'style', 'link', 'meta', 'base', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript', 'video', 'audio', 'picture', 'img']);
const attributes = new Set(['class', 'id', 'style', 'title', 'role', 'lang', 'dir', 'colspan', 'rowspan', 'type', 'value', 'name', 'placeholder',
  'checked', 'selected', 'open', 'for', 'min', 'max', 'step', 'width', 'height']);
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function element(node: Tree.Node): node is Tree.Element { return 'tagName' in node; }
function attribute(node: Tree.Element, name: string) { return node.attrs.find(item => item.name === name && !item.namespace)?.value; }

export async function renderStaticPreview(revision: string, entry: string, html: string,
  readStyle: (path: string) => Promise<string | undefined>): Promise<ApplicationPreview> {
  const page = parse(html, { scriptingEnabled: false });
  const htmlNode = page.childNodes.find(node => element(node) && node.tagName === 'html') as Tree.Element | undefined;
  const body = htmlNode?.childNodes.find(node => element(node) && node.tagName === 'body') as Tree.Element | undefined;
  const limits = new Set<string>();
  const styles: Array<{ text: string } | { path: string }> = [];

  function inspect(node: Tree.Node, depth = 0) {
    if (depth > 64) { limits.add('Deeply nested markup was omitted.'); return; }
    if (element(node)) {
      if (node.tagName === 'script') limits.add('JavaScript was omitted. Vite and server runtimes require a separate isolated preview worker.');
      if (['img', 'svg', 'math', 'video', 'audio', 'iframe', 'object', 'embed'].includes(node.tagName)) limits.add('Media and embedded content were omitted.');
      if (node.tagName === 'style') {
        if (styles.length >= 8) limits.add('Additional stylesheets were omitted.');
        else styles.push({ text: node.childNodes.map(item => 'value' in item ? item.value : '').join('') });
      }
      if (node.tagName === 'link' && attribute(node, 'rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) {
        const href = attribute(node, 'href');
        if (href && /^[\w ./-]+\.css$/i.test(href) && !href.startsWith('//') && styles.length < 8) {
          const path = href.startsWith('/') ? posix.normalize(href.slice(1)) : posix.join(posix.dirname(entry), href);
          try { styles.push({ path: sourcePath(path) }); }
          catch { limits.add('A stylesheet outside the source snapshot was omitted.'); }
        } else limits.add('An external or unsupported stylesheet was omitted.');
      }
    }
    if ('childNodes' in node) for (const child of node.childNodes) inspect(child, depth + 1);
  }

  function render(node: Tree.Node, depth = 0): string {
    if (depth > 64) return '';
    if (node.nodeName === '#text' && 'value' in node) return escape(node.value);
    if (!element(node) || discard.has(node.tagName) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return '';
    const children = node.childNodes.map(child => render(child, depth + 1)).join('');
    const tag = node.tagName === 'a' ? 'span' : node.tagName === 'form' ? 'div' : node.tagName;
    if (!markup.has(tag)) return children;
    const attrs = node.attrs.filter(item => !item.namespace && (attributes.has(item.name) || /^aria-[a-z-]+$/.test(item.name)))
      .map(item => ' ' + item.name + '="' + escape(item.value) + '"').join('');
    const disabled = ['input', 'textarea', 'button', 'select'].includes(tag) ? ' disabled' : '';
    return '<' + tag + attrs + disabled + '>' + (voids.has(tag) ? '' : children + '</' + tag + '>');
  }

  inspect(page);
  const css: string[] = [];
  let size = 0;
  for (const style of styles) {
    const text = 'text' in style ? style.text : await readStyle(style.path);
    if (text === undefined) { limits.add('A linked stylesheet is missing from this revision.'); continue; }
    size += Buffer.byteLength(text);
    if (size > 256 * 1024) { limits.add('Stylesheet size limit reached.'); break; }
    css.push('<style>' + text.replace(/<\/style/gi, '<\\/style') + '</style>');
  }
  const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
  const document = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' + css.join('') +
    '</head><body' + (body && attribute(body, 'class') ? ' class="' + escape(attribute(body, 'class')!) + '"' : '') + '>' +
    (body?.childNodes.map(node => render(node)).join('') ?? '') + '</body></html>';
  return { revision, entry, runtime: 'static-html', document, limitations: [...limits] };
}

export function previewEntry(path: string) {
  if (!/\.html?$/i.test(path)) throw new InputError('Choose an HTML entry file for static preview', 415);
  return sourcePath(path);
}
