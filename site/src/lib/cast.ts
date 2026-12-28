/**
 * El elemento `<arcli-cast>`: reproduce una grabacion de terminal con asciinema-player (HTML en `cast-markup.mjs`).
 * El reproductor se baja recien cuando la grabacion esta por verse y con la pagina ya cargada, arranca solo, se frena
 * al salir de pantalla y, con movimiento reducido, queda quieto en el cuadro final. Con el foco, Espacio pausa y las
 * flechas avanzan.
 */
import type { Options, Player } from 'asciinema-player';

/** Las pausas largas de la grabacion (lo que tarda ARCA) se acortan a esto, en segundos. */
const IDLE_TIME_LIMIT = 3;

async function createPlayer(element: HTMLElement): Promise<Player> {
  const [{ create }] = await Promise.all([
    import('asciinema-player'),
    import('asciinema-player/dist/bundle/asciinema-player.css'),
    // El reproductor mide la letra al montarse.
    document.fonts.load("1em 'JetBrains Mono'"),
  ]);
  const { cols, end, options, rows, src } = element.dataset;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { autoplay = true, ...chosen } = JSON.parse(options ?? '{}') as Options;
  const player = create(src!, element, {
    cols: Number(cols),
    controls: 'auto',
    fit: 'both',
    idleTimeLimit: IDLE_TIME_LIMIT,
    loop: true,
    rows: Number(rows),
    terminalFontFamily: 'var(--sl-font-mono)',
    theme: 'arcli',
    ...chosen,
    autoPlay: false,
    // El momento del cuadro final; con las pausas acortadas queda despues del final, que es el mismo cuadro.
    poster: still || !autoplay ? `npt:${end}` : undefined,
  });

  player.el.setAttribute('aria-label', element.getAttribute('aria-label') ?? '');
  element.dataset.autoplay = String(autoplay && !still);

  return player;
}

class ArcliCast extends HTMLElement {
  private player?: Promise<Player>;
  private observer?: IntersectionObserver;
  /** Si al volver a la pantalla hay que seguir: quien la pauso a mano la encuentra pausada. */
  private resume = false;
  private playing = false;

  connectedCallback() {
    this.observer = new IntersectionObserver(([entry]) => void this.show(entry.isIntersecting), { threshold: 0.25 });
    const observe = () => this.observer?.observe(this);

    if (document.readyState === 'complete') observe();
    else addEventListener('load', observe, { once: true });
  }

  disconnectedCallback() {
    this.observer?.disconnect();
  }

  private async show(visible: boolean) {
    if (!this.player) {
      if (!visible) return;
      this.player = this.start();
    }

    const player = await this.player.catch(() => undefined);
    if (!player) return;

    if (!visible) {
      this.resume = this.playing;
      if (this.playing) await player.pause();
    } else if (this.resume) {
      await player.play();
    }
  }

  private async start(): Promise<Player> {
    try {
      const player = await createPlayer(this);

      player.addEventListener('playing', () => (this.playing = true));
      player.addEventListener('pause', () => (this.playing = false));
      player.addEventListener('ended', () => (this.playing = false));
      this.resume = this.dataset.autoplay === 'true';

      return player;
    } catch (error) {
      // Sin reproductor (no bajo), queda el cuadro final.
      const image = new Image();
      image.src = this.dataset.final!;
      image.alt = this.getAttribute('aria-label') ?? '';
      this.replaceChildren(image);
      throw error;
    }
  }
}

if (!customElements.get('arcli-cast')) customElements.define('arcli-cast', ArcliCast);
