/**
 * El confeti del botón "Copiar" de la instalación: unas partículas con los colores de la marca que salen del botón y se
 * borran al terminar. Con movimiento reducido no sale nada.
 */
const COLORS = ['--arcli-celeste', '--arcli-lavanda', '--arcli-sol', '--arcli-term-teal'];
const COUNT = 26;

export function burst(from: HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const styles = getComputedStyle(from);
  const colors = COLORS.map((name) => styles.getPropertyValue(name).trim()).filter(Boolean);
  const box = from.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;

  for (let index = 0; index < COUNT; index += 1) {
    const piece = document.createElement('span');
    // Va en el body, fuera de `.arcli-landing`: el prefijo evita chocar con otra clase
    piece.className = 'arcli-confetti';
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = colors[index % colors.length] ?? 'currentColor';
    document.body.append(piece);

    const angle = Math.random() * Math.PI * 2;
    const distance = 40 + Math.random() * 70;
    const dx = Math.cos(angle) * distance;
    // Un poco hacia abajo, como si cayera
    const dy = Math.sin(angle) * distance + 30;
    const animation = piece.animate(
      [
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
        {
          opacity: 0,
          transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${Math.random() * 540}deg) scale(0.6)`,
        },
      ],
      { duration: 700 + Math.random() * 400, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
    );
    animation.onfinish = () => piece.remove();
    animation.oncancel = () => piece.remove();
  }
}
