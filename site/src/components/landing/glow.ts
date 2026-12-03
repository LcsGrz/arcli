/**
 * La luz de las tarjetas de la portada (`.vlist a` y `.pick-row`): cada una lleva en `--mx` y `--my` dónde está el
 * mouse, y `landing.css` pinta ahí el halo. Con el dedo no hace nada: no hay hover.
 */
export function followPointer(cards: Iterable<HTMLElement>) {
  for (const card of cards) {
    card.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse') return;
      const box = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - box.left}px`);
      card.style.setProperty('--my', `${event.clientY - box.top}px`);
    });
  }
}
