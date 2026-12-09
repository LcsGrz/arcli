import { renderPanel } from '../primitives/renderPanel';
import { uiSymbol } from '../primitives/symbols';
import {
  centerText,
  colorize,
  paintAndWrap,
  type UiTextColor,
  visibleWidth,
  wrapBalancedText,
} from '../primitives/text';
import type { UiBorderType, UiWidthPreset } from '../theme/theme';

// Un panel por rol (docs/design-system.md, "Paneles"): cada uno fija su borde, ancho y color, asi el mismo
// contenido se ve igual en todos los comandos.

type PanelContent = string | readonly string[];

/** El estado al pie (`APROBADO`, `TODO LISTO`) y su color, que tambien toma el titulo. */
export interface PanelStatus {
  readonly footer?: string;
  /** Color del pie cuando no es el del titulo, por ejemplo una nota atenuada. */
  readonly footerTone?: UiTextColor;
  readonly tone?: UiTextColor;
}

function statusPanelFor(
  borderType: UiBorderType,
  width: UiWidthPreset,
  title: string,
  content: PanelContent,
  { footer, footerTone, tone }: PanelStatus = {},
): string {
  return renderPanel({
    borderType,
    content,
    contentAlign: 'left',
    footer,
    footerColor: footerTone ?? tone,
    footerDivider: Boolean(footer),
    title,
    titleColor: tone,
    width,
  });
}

function messagePanelFor(borderType: UiBorderType, color: UiTextColor, title: string, content: PanelContent): string {
  return renderPanel({ borderType, content, contentAlign: 'left', title, titleColor: color, width: 'wide' });
}

/** Comprobante: vista previa y resultado. Mas angosto, como un ticket, y centrado. */
export function ticketPanel(title: string, content: PanelContent, status?: PanelStatus): string {
  return statusPanelFor('ticket', 'ticket', title, content, status);
}

/** Ficha de consulta: config, padrón, FCE, parámetros, plugin de PDF. */
export function sheetPanel(title: string, content: PanelContent, status?: PanelStatus): string {
  return statusPanelFor('sheet', 'standard', title, content, status);
}

/** Revisión con veredicto al pie, como `config revisar`. */
export function checklistPanel(title: string, content: PanelContent, status: PanelStatus): string {
  return statusPanelFor('checklist', 'wide', title, content, status);
}

/** Lo que acompaña a un listado. */
export interface ListingOptions {
  /**
   * Lo que explica la tabla (qué marca la fila resaltada, de dónde salen los datos, qué comando sigue), una idea por
   * línea: va afuera del panel, debajo del borde, centrada y atenuada. Un `''` deja una línea en blanco.
   */
  readonly legend?: readonly string[];
  /**
   * Columnas para el contenido, si no son las de la terminal (el storybook arma una terminal angosta): el panel y su
   * leyenda miden eso más los bordes y el margen.
   */
  readonly contentWidth?: number;
}

/** Bordes y margen de dos espacios de cada lado: lo que el panel suma al contenido. */
const PANEL_FRAME_WIDTH = 6;

/** Las líneas de la leyenda, cada una partida al ancho del panel en líneas parejas y centrada en él. */
function renderLegend(legend: readonly string[], width: number): string[] {
  return legend.flatMap((item) =>
    item === ''
      ? ['']
      : paintAndWrap(
          item,
          (text) => colorize(text, 'muted'),
          (text) => wrapBalancedText(text, width),
        ).map((line) => centerText(line, width)),
  );
}

/** Listado en tabla, como los últimos comprobantes. Sin color en el borde; la leyenda va debajo, afuera. */
export function listingPanel(
  title: string,
  content: PanelContent,
  { contentWidth, legend = [] }: ListingOptions = {},
): string {
  const panelWidth = contentWidth === undefined ? 'wide' : contentWidth + PANEL_FRAME_WIDTH;
  const panel = renderPanel({
    borderType: 'listing',
    content,
    contentAlign: 'left',
    maxWidth: panelWidth,
    title,
    width: panelWidth,
  });

  return withLegend(panel, legend);
}

/**
 * Un panel con su leyenda debajo, afuera del borde, tras una línea en blanco: centrada en el ancho del panel, atenuada
 * y partida a ese ancho. La de `listingPanel`, y la de cualquier otro panel que explique de dónde salen sus datos (el
 * pie de `consultar`). Sin leyenda, el panel tal cual.
 */
export function withLegend(panel: string, legend: readonly string[]): string {
  if (legend.length === 0) {
    return panel;
  }

  const lastLine = panel.slice(panel.lastIndexOf('\n') + 1);
  // Un panel centrado en la terminal (el ticket) empieza con espacios: la leyenda se centra en el panel, no en eso.
  const indent = /^ */.exec(lastLine)?.[0] ?? '';
  const lines = renderLegend(legend, visibleWidth(lastLine) - indent.length);

  return [panel, '', ...lines.map((line) => (line === '' ? line : `${indent}${line}`))].join('\n');
}

/** Observaciones y avisos. */
export function attentionPanel(title: string, content: PanelContent): string {
  return messagePanelFor('attention', 'warning', title, content);
}

/** Un aviso de `attentionNoticesPanel`: un párrafo y, si trae, su lista. */
export interface AttentionNotice {
  readonly items?: readonly string[];
  readonly text: string;
}

/**
 * Varios avisos en un panel de atención: un párrafo por aviso, separados por una línea en blanco, y la lista de cada uno
 * con viñetas (al partirse, la línea sigue alineada al texto).
 */
export function attentionNoticesPanel(title: string, notices: readonly AttentionNotice[]): string {
  const content = notices
    .map(({ items = [], text }) => [text, ...items.map((item) => `${uiSymbol('bullet')} ${item}`)].join('\n'))
    .join('\n\n');

  return attentionPanel(title, content);
}

/** Sugerencias. */
export function tipPanel(title: string, content: PanelContent): string {
  return messagePanelFor('tip', 'warning', title, content);
}

/** Errores como lista, por ejemplo los que devuelve ARCA. Para un error del CLI, `errorPanel`. */
export function errorListPanel(title: string, content: PanelContent): string {
  return messagePanelFor('error', 'danger', title, content);
}

/** JSON y respuesta bruta. */
export function dataPanel(title: string, content: PanelContent): string {
  return messagePanelFor('data', 'subtle', title, content);
}
