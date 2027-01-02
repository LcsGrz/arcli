/**
 * Las herramientas del sitio (`<!-- arcli: herramienta=… -->`, `scripts/transforms/tools.mjs`): contestan mientras
 * escribís, en el navegador y sin mandar nada.
 */
import { escapeHtml, url } from '../../site';

import { cuitResult } from './cuit';
import { type IvaDirection, type IvaRate, ivaResult } from './iva';
import { type Buyer, letterResult, type Seller } from './letter';
import { type Activity, categoryResult } from './monotributo';
import type { ToolResult } from './result';

const today = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()).replace(/-/g, '');

/** Lo que contesta cada una, o `undefined` si todavía no hay nada escrito. */
const TOOLS: Record<string, (read: (name: string) => string) => ToolResult | undefined> = {
  cuit: (read) => (read('cuit').trim() ? cuitResult(read('cuit')) : undefined),
  iva: (read) =>
    read('importe').trim()
      ? ivaResult(read('importe'), read('alicuota') as IvaRate, read('cuenta') as IvaDirection)
      : undefined,
  letra: (read) => letterResult(read('vende') as Seller, read('compra') as Buyer),
  monotributo: (read) =>
    read('facturado').trim() ? categoryResult(read('facturado'), read('actividad') as Activity, today()) : undefined,
};

export function resultHtml({ command, link, rows = [], text, title, tone }: ToolResult): string {
  const list = rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`);

  return [
    `<div class="arcli-tool-answer ${tone}"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(text)}</p>`,
    list.length > 0 ? `<dl>${list.join('')}</dl>` : '',
    command ? `<p class="cmd"><code>${escapeHtml(command)}</code></p>` : '',
    link ? `<a href="${escapeHtml(url(link.href))}">${escapeHtml(link.text)} →</a>` : '',
    '</div>',
  ].join('');
}

export function initTools() {
  for (const form of document.querySelectorAll<HTMLFormElement>('form.arcli-tool')) {
    const answer = TOOLS[form.dataset.tool ?? ''];
    const output = form.querySelector('output');
    if (!answer || !output) continue;

    const update = () => {
      const data = new FormData(form);
      const result = answer((name) => String(data.get(name) ?? ''));

      output.innerHTML = result ? resultHtml(result) : '';
    };

    form.addEventListener('input', update);
    form.addEventListener('submit', (event) => event.preventDefault());
    update();
  }
}
