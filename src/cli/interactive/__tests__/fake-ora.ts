/**
 * Un `ora` falso para `vi.mock('ora', ...)`: anota cada spinner y si sigue girando, sin escribir nada. Va aparte (sin
 * imports) porque lo carga el `vi.mock` antes que el resto del programa.
 */

interface FakeSpinner {
  isSpinning: boolean;
  text: string;
  stop: () => FakeSpinner;
}

const started: FakeSpinner[] = [];
/** Cada texto que mostró algún spinner, en orden: el del comienzo y los que se le pusieron después. */
const shown: string[] = [];

export function fakeOra(): { default: (options: { readonly text?: string }) => { start: () => FakeSpinner } } {
  return {
    default: (options) => ({
      start: () => {
        let text = options.text ?? '';
        const spinner: FakeSpinner = {
          isSpinning: true,
          stop: () => {
            spinner.isSpinning = false;

            return spinner;
          },
          get text() {
            return text;
          },
          set text(next: string) {
            text = next;
            shown.push(next);
          },
        };

        shown.push(text);

        started.push(spinner);

        return spinner;
      },
    }),
  };
}

/** Los textos de los spinners que siguen girando. */
export function spinning(): string[] {
  return started.filter((spinner) => spinner.isSpinning).map((spinner) => spinner.text);
}

/** Todos los textos que mostraron los spinners desde el último `resetSpinners`, también los ya frenados. */
export function spinnerTexts(): string[] {
  return [...shown];
}

export function resetSpinners(): void {
  started.splice(0);
  shown.splice(0);
}
