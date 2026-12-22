/** El principio de cada formato que se puede poner en un PDF. */
const SIGNATURES = [
  ['png', [0x89, 0x50, 0x4e, 0x47]],
  ['jpeg', [0xff, 0xd8]],
] as const;

/** El formato de una imagen por su contenido, no por su extensión: un WebP puede llamarse `logo.png`. */
export function imageType(content: Uint8Array): 'jpeg' | 'png' | undefined {
  return SIGNATURES.find(([, signature]) => signature.every((byte, index) => content[index] === byte))?.[0];
}
