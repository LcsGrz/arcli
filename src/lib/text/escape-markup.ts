/** Un texto para el contenido de una etiqueta de HTML o XML. No sirve para un atributo: no escapa las comillas. */
export function escapeMarkup(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
