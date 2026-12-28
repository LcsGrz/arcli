/**
 * El elemento `<arcli-cast>`: reproduce una grabacion de terminal con asciinema-player (HTML en `cast-markup.mjs`).
 * El reproductor se baja recien cuando la grabacion esta por verse y con la pagina ya cargada, arranca solo, se frena
 * al salir de pantalla y, con movimiento reducido, queda quieto en el cuadro final. Con el foco, Espacio pausa y las
 * flechas avanzan.
 */
import type { Player } from 'asciinema-player';

/** Las pausas largas de la grabacion (lo que tarda ARCA) se acortan a esto, en segundos. */
const IDLE_TIME_LIMIT = 3;

async function createPlayer(element: HTMLElement, still: boolean): Promise<Player> {
  const { cols, end, rows, src } = element.dataset;
  // La grabacion se pide aca y no en el reproductor: si no baja, falla y queda el cuadro final.
  const [{ create }, recording] = await Promise.all([
    import('asciinema-player'),
    fetch(src!),
    import('asciinema-player/dist/bundle/asciinema-player.css'),
    // El reproductor mide la letra al montarse; si la fuente no baja, usa la que haya.
    document.fonts.load("1em 'JetBrains Mono'").catch(() => []),
  ]);
  if (!recording.ok) throw new Error(`${src}: ${recording.status}`);

  return create({ data: recording }, element, {
    cols: Number(cols),
    controls: 'auto',
    fit: 'both',
    idleTimeLimit: IDLE_TIME_LIMIT,
    loop: true,
    // El momento del cuadro final; con las pausas acortadas queda despues del final, que es el mismo cuadro.
    poster: still ? `npt:${end}` : undefined,
    rows: Number(rows),
    terminalFontFamily: 'var(--sl-font-mono)',
    theme: 'arcli',
  });
}

class ArcliCast extends HTMLElement {
  private player?: Promise<Player>;
  private observer?: IntersectionObserver;
  private visible = false;
  /** Si tiene que estar andando cuando se ve: quien la pauso a mano la encuentra pausada. */
  private wanted = !matchMedia('(prefers-reduced-motion: reduce)').matches;

  connectedCallback() {
    this.observer = new IntersectionObserver((entries) => void this.show(entries.at(-1)!.isIntersecting), {
      threshold: 0.25,
    });
    const observe = () => this.observer?.observe(this);

    if (document.readyState === 'complete') observe();
    else addEventListener('load', observe, { once: true });
  }

  disconnectedCallback() {
    this.observer?.disconnect();
  }

  private async show(visible: boolean) {
    this.visible = visible;
    if (!this.player && !visible) return;
    this.player ??= this.start();

    // Despues de esperar vale lo ultimo que se vio: mientras cargaba pudo salir de pantalla.
    const player = await this.player.catch(() => undefined);
    if (!player || !this.wanted) return;

    // El reproductor hace los pedidos en orden: una pausa pedida mientras arranca llega despues de arrancar.
    if (this.visible) await player.play();
    else await player.pause();
  }

  private async start(): Promise<Player> {
    try {
      const player = await createPlayer(this, !this.wanted);

      // Solo lo que pasa a la vista lo decidio quien mira: lo demas es de `show`.
      player.addEventListener('play', () => (this.wanted ||= this.visible));
      player.addEventListener('pause', () => (this.wanted &&= !this.visible));

      return player;
    } catch (error) {
      // Sin reproductor o sin grabacion, queda el cuadro final.
      const image = new Image();
      image.src = this.dataset.final!;
      image.alt = this.getAttribute('aria-label') ?? '';
      this.replaceChildren(image);
      throw error;
    }
  }
}

if (!customElements.get('arcli-cast')) customElements.define('arcli-cast', ArcliCast);
