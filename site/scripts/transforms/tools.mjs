import { BUNDLED_MONOTRIBUTO_TABLE } from '../../../src/modules/monotributo/monotributo.bundled.ts';

const option = ([value, label]) => `<option value="${value}">${label}</option>`;

const choices = (name, legend, options) =>
  `<fieldset><legend>${legend}</legend>${options
    .map(
      ([value, label], index) =>
        `<label><input type="radio" name="${name}" value="${value}"${index === 0 ? ' checked' : ''}><span>${label}</span></label>`,
    )
    .join('')}</fieldset>`;

const field = (name, label, placeholder, inputmode) =>
  `<label class="field"><span>${label}</span><input type="text" name="${name}" placeholder="${placeholder}" inputmode="${inputmode}" autocomplete="off"></label>`;

const BUYERS = [
  ['consumidor-final', 'Un consumidor final'],
  ['responsable-monotributo', 'Un monotributista'],
  ['responsable-inscripto', 'Un responsable inscripto'],
  ['sujeto-exento', 'Alguien exento de IVA'],
  ['exportacion', 'Alguien de otro país, que lo usa allá'],
];

const OTHER_BUYERS = [
  ['cliente-del-exterior', 'Alguien de otro país, que lo usa en Argentina'],
  ['monotributista-social', 'Un monotributista social'],
  ['monotributo-trabajador-independiente-promovido', 'Un trabajador independiente promovido'],
  ['sujeto-no-categorizado', 'Un sujeto no categorizado'],
  ['proveedor-del-exterior', 'Un proveedor del exterior'],
  ['iva-liberado', 'IVA liberado (Ley 19.640)'],
  ['iva-no-alcanzado', 'IVA no alcanzado'],
];

/** Los campos de cada herramienta. Lo que contestan está en `src/lib/docs/tools/`. */
export const TOOL_FIELDS = {
  cuit: field('cuit', 'CUIT o CUIL', '20-16859820-4', 'numeric'),
  iva: `${
    choices('cuenta', '¿Qué querés hacer?', [
      ['sacar', 'Sacarle el IVA a un total'],
      ['agregar', 'Sumarle el IVA a un precio'],
    ]) + field('importe', 'Importe', '12.100', 'decimal')
  }<label class="field"><span>Alícuota</span><select name="alicuota">${[
    ['21', '21% (la general)'],
    ['10.5', '10,5%'],
    ['27', '27%'],
    ['5', '5%'],
    ['2.5', '2,5%'],
    ['0', '0%'],
  ]
    .map(option)
    .join('')}</select></label>`,
  letra: `${choices('vende', '¿Qué sos?', [
    ['monotributo', 'Monotributista'],
    ['responsable-inscripto', 'Responsable inscripto'],
    ['exento', 'Exento de IVA'],
  ])}<label class="field"><span>¿A quién le vendés?</span><select name="compra">${BUYERS.map(option).join('')}<optgroup label="Otros casos">${OTHER_BUYERS.map(option).join('')}</optgroup></select></label>`,
  monotributo:
    choices('actividad', '¿Qué hacés?', [
      ['services', 'Servicios'],
      ['sales', 'Vendo cosas'],
    ]) + field('facturado', 'Cuánto facturaste en los últimos 12 meses', '18.000.000', 'decimal'),
};

const PESOS = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pesos = (value) => `$ ${PESOS.format(value).replace(/,00$/, '')}`;

/** La tabla de categorías que trae ARCLI: así no hay otra copia para actualizar. */
function monotributoTable() {
  const { categories, validFrom } = BUNDLED_MONOTRIBUTO_TABLE;
  const since = `${validFrom.slice(6)}/${validFrom.slice(4, 6)}/${validFrom.slice(0, 4)}`;

  return [
    `Valores de ARCA que rigen desde el ${since}:`,
    '',
    '| Categoría | Tope en 12 meses | Cuota, servicios | Cuota, venta de cosas |',
    '| --- | --- | --- | --- |',
    ...categories.map(
      ({ grossIncomeLimit, letter, monthlyFee }) =>
        `| ${letter} | ${pesos(grossIncomeLimit)} | ${pesos(monthlyFee.services)} | ${pesos(monthlyFee.sales)} |`,
    ),
  ].join('\n');
}

/**
 * `<!-- arcli: herramienta=nombre -->` y la linea siguiente (en GitHub, el link al sitio): un formulario que contesta en
 * el navegador. `<!-- arcli: tabla-monotributo -->` y la linea siguiente: la tabla de categorias.
 */
export function tools(text) {
  return text
    .replace(/<!-- arcli: herramienta=(\w+) -->\n+[^\n]+/g, (_, name) => {
      const fields = TOOL_FIELDS[name];
      if (!fields) throw new Error(`No hay una herramienta "${name}"`);

      return `<form class="arcli-tool not-content" data-tool="${name}">${fields}<output aria-live="polite"></output><noscript>Esta herramienta necesita JavaScript.</noscript></form>`;
    })
    .replace(/<!-- arcli: tabla-monotributo -->\n+[^\n]+/g, monotributoTable);
}
