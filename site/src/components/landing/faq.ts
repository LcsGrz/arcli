/**
 * Las preguntas de la portada se abren y se cierran suave: la respuesta crece desde 0 hasta su alto (o al revés) con la
 * Web Animations API, que anda en todos los navegadores. `<details>` sigue siendo nativo: sin script, con movimiento
 * reducido o al buscar en la página se abre de golpe, como siempre.
 */
const DURATION_MS = 320;
const EASING = 'cubic-bezier(0.3, 0, 0.2, 1)';

export function smoothDetails(items: Iterable<HTMLDetailsElement>) {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  for (const details of items) {
    const summary = details.querySelector('summary');
    const answer = summary?.nextElementSibling;
    if (!summary || !(answer instanceof HTMLElement)) continue;

    let running: Animation | undefined;

    summary.addEventListener('click', (event) => {
      if (reduceMotion.matches) return;
      event.preventDefault();

      // Si se toca de nuevo a mitad de camino, arranca desde donde está
      const from = running ? answer.getBoundingClientRect().height : undefined;
      running?.cancel();

      const opening = !details.open || details.dataset.closing === 'true';
      details.open = true;
      delete details.dataset.closing;

      const full = answer.getBoundingClientRect().height;
      const margin = getComputedStyle(answer).marginBottom;
      const closed = { height: '0px', marginBottom: '0px', opacity: 0 };
      const shown = { height: `${full}px`, marginBottom: margin, opacity: 1 };
      const start = from === undefined ? (opening ? closed : shown) : { ...shown, height: `${from}px` };

      if (!opening) details.dataset.closing = 'true';
      answer.style.overflow = 'hidden';
      running = answer.animate([start, opening ? shown : closed], { duration: DURATION_MS, easing: EASING });
      running.onfinish = () => {
        running = undefined;
        answer.style.overflow = '';
        if (!opening) details.open = false;
        delete details.dataset.closing;
      };
    });
  }
}
