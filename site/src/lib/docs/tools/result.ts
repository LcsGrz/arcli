/** Lo que contesta una herramienta: lo mismo para todas, así se dibuja en un solo lugar (`index.ts`). */
export interface ToolResult {
  /** Un comando de ARCLI para hacerlo. */
  readonly command?: string;
  /** Una página del sitio para seguir, sin la `/` de adelante. */
  readonly link?: { readonly href: string; readonly text: string };
  /** Datos sueltos, uno por fila. */
  readonly rows?: ReadonlyArray<readonly [label: string, value: string]>;
  readonly text: string;
  readonly title: string;
  /** `aviso`: lo escrito está mal o hay algo para mirar. */
  readonly tone: 'aviso' | 'bien';
}
