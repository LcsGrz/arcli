/** Cuentas de color: contraste de WCAG, ajuste de luminosidad conservando el tono y la paleta de 256 colores. */

export type Rgb = readonly [red: number, green: number, blue: number];

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);

  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function linear(channel: number): number {
  const value = channel / 255;

  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** La luminancia relativa de WCAG, de 0 (negro) a 1 (blanco). */
function luminance([red, green, blue]: Rgb): number {
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

export function contrastRatio(one: Rgb, other: Rgb): number {
  const first = luminance(one);
  const second = luminance(other);

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function toHsl([red, green, blue]: Rgb): [number, number, number] {
  const [r, g, b] = [red / 255, green / 255, blue / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;

  if (delta === 0) {
    return [0, 0, lightness];
  }

  const hue = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;

  return [hue, delta / (1 - Math.abs(2 * lightness - 1)), lightness];
}

function fromHsl(hue: number, saturation: number, lightness: number): Rgb {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs((hue % 2) - 1));
  const base = lightness - chroma / 2;
  const channel = (offset: number) => {
    // La posición del canal en la rueda del tono, que va de 0 a 6.
    const position = (hue + offset) % 6;
    const value = position < 1 || position >= 5 ? chroma : position < 2 || position >= 4 ? second : 0;

    return Math.round((value + base) * 255);
  };

  return [channel(0), channel(4), channel(2)];
}

/**
 * `color` si ya contrasta `minimum` contra `background`; si no, con la luminosidad movida lo justo (hacia el claro en un
 * fondo oscuro, hacia el oscuro en uno claro), sin cambiar el tono ni la saturación.
 */
export function ensureContrast(color: Rgb, background: Rgb, minimum: number): Rgb {
  if (contrastRatio(color, background) >= minimum) {
    return color;
  }

  const [hue, saturation, lightness] = toHsl(color);
  const darkBackground = contrastRatio(background, [255, 255, 255]) > contrastRatio(background, [0, 0, 0]);
  let failing = lightness;
  let passing = darkBackground ? 1 : 0;

  for (let step = 0; step < 20; step += 1) {
    const middle = (failing + passing) / 2;

    if (contrastRatio(fromHsl(hue, saturation, middle), background) >= minimum) {
      passing = middle;
    } else {
      failing = middle;
    }
  }

  return fromHsl(hue, saturation, passing);
}

function toLab([red, green, blue]: Rgb): [number, number, number] {
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const scale = (value: number) => (value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116);
  const x = scale((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = scale(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = scale((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);

  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** Qué tan distintos se ven dos colores (ΔE de CIE76): 0 es el mismo. */
export function colorDistance(one: Rgb, other: Rgb): number {
  const a = toLab(one);
  const b = toLab(other);

  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const cubeLevel = (step: number): number => (step === 0 ? 0 : 55 + step * 40);

/**
 * El color del índice `index` (16 a 255) de la paleta de 256: el cubo de 6x6x6 y los grises.
 *
 * @internal Exportado para los tests.
 */
export function ansi256Rgb(index: number): Rgb {
  if (index >= 232) {
    const gray = 8 + (index - 232) * 10;

    return [gray, gray, gray];
  }

  const cube = index - 16;

  return [cubeLevel(Math.floor(cube / 36)), cubeLevel(Math.floor(cube / 6) % 6), cubeLevel(cube % 6)];
}

const ANSI_256_INDEXES = Array.from({ length: 240 }, (_, offset) => offset + 16);

/** El índice de la paleta de 256 más parecido a `color`, entre los que cumplen `accepts`. */
export function nearestAnsi256(color: Rgb, accepts: (candidate: Rgb) => boolean = () => true): number {
  let best = 16;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const index of ANSI_256_INDEXES) {
    const candidate = ansi256Rgb(index);
    const distance = colorDistance(color, candidate);

    if (distance < bestDistance && accepts(candidate)) {
      best = index;
      bestDistance = distance;
    }
  }

  return best;
}
