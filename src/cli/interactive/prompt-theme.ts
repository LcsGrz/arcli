import { colorize, hasActiveTheme } from '../../ui';

/**
 * Los colores propios de @inquirer (la opción marcada, la respuesta, el error) con los del tema elegido: van al principio
 * del `style` de cada pregunta, que se queda con lo suyo. Sin tema, nada: quedan los de la librería.
 */
type Paint = (text: string) => string;
type PromptStyleName = 'answer' | 'defaultAnswer' | 'error' | 'help' | 'highlight' | 'key';

export function promptColors(): Readonly<Partial<Record<PromptStyleName, Paint>>> {
  if (!hasActiveTheme()) {
    return {};
  }

  return {
    answer: (text: string) => colorize(text, 'info'),
    defaultAnswer: (text: string) => colorize(`(${text})`, 'muted'),
    error: (text: string) => colorize(`> ${text}`, 'danger'),
    help: (text: string) => colorize(text, 'muted'),
    highlight: (text: string) => colorize(text, 'info'),
    key: (text: string) => colorize(`<${text}>`, 'info'),
  };
}
