import { startSpinner } from './spinner';

/** Un spinner que cambia de paso, y se saca antes de preguntar. */
export function createProgress(json: boolean) {
  let spinner: ReturnType<typeof startSpinner> = null;
  const stop = () => {
    spinner?.stop();
  };

  return {
    show(text: string) {
      stop();
      spinner = json ? null : startSpinner(text);
    },
    /** Cambia el texto del que está girando. */
    setText: (text: string) => {
      if (spinner) {
        spinner.text = text;
      }
    },
    stop,
  };
}
