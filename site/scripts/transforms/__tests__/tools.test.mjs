import { describe, expect, it } from 'vitest';

import { TOOL_FIELDS, tools } from '../tools.mjs';

describe('tools', () => {
  it.each(Object.keys(TOOL_FIELDS))('`herramienta=%s` pasa a ser su formulario, y se va el link al sitio', (name) => {
    const html = tools(`Antes.\n\n<!-- arcli: herramienta=${name} -->\n\nEstá en [el sitio](https://x).\n\nDespués.`);

    expect(html).toMatch(new RegExp(`^Antes\\.\\n\\n<form [^>]*data-tool="${name}">.*</form>\\n\\nDespués\\.$`));
    expect(html).not.toContain('el sitio');
  });

  it('una herramienta que no existe frena el build', () => {
    expect(() => tools('<!-- arcli: herramienta=otra -->\n\nx')).toThrow('No hay una herramienta "otra"');
  });

  it('`tabla-monotributo` pasa a ser la tabla que trae ARCLI, con su fecha y de la A a la K', () => {
    const table = tools('<!-- arcli: tabla-monotributo -->\n\nx');

    expect(table).toMatch(/^Valores de ARCA que rigen desde el \d{2}\/\d{2}\/\d{4}:/);
    expect(table.match(/^\| [A-K] \|/gm)).toHaveLength(11);
  });
});
