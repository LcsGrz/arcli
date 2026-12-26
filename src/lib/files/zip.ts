/** Un Excel (`.xlsx`) y un ZIP empiezan con los mismos bytes. */
export function isZip(content: Uint8Array): boolean {
  return [0x50, 0x4b, 0x03, 0x04].every((byte, index) => content[index] === byte);
}
