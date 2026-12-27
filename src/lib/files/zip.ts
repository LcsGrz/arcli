import { crc32, deflateRawSync } from 'node:zlib';

/** Un Excel (`.xlsx`) y un ZIP empiezan con los mismos bytes. */
export function isZip(content: Uint8Array): boolean {
  return [0x50, 0x4b, 0x03, 0x04].every((byte, index) => content[index] === byte);
}

const LOCAL_HEADER = 0x04_03_4b_50;
const CENTRAL_HEADER = 0x02_01_4b_50;
const END_OF_DIRECTORY = 0x06_05_4b_50;
const VERSION = 20;
/** Los nombres van en UTF-8. */
const UTF8_NAMES = 0x08_00;
const DEFLATE = 8;
/** 1/1/1980, la primera que admite el formato: el mismo contenido da siempre el mismo archivo. */
const DATE = 0x00_21;

/** Números de una cabecera, uno atrás del otro, de `size` bytes cada uno. */
function littleEndian(size: 2 | 4, values: readonly number[]): Buffer {
  const bytes = Buffer.alloc(size * values.length);

  for (const [index, value] of values.entries()) {
    bytes.writeUIntLE(value, index * size, size);
  }

  return bytes;
}

const u16 = (...values: readonly number[]) => littleEndian(2, values);
const u32 = (...values: readonly number[]) => littleEndian(4, values);

/** Un ZIP con esos archivos de texto. Sin ZIP64: hasta 4 GB y 65.535 archivos. */
export function writeZip(files: ReadonlyArray<readonly [name: string, content: string]>): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const [path, content] of files) {
    const name = Buffer.from(path);
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    // Lo que se repite en la cabecera de cada archivo y en el directorio del final.
    const common = Buffer.concat([
      u16(VERSION, UTF8_NAMES, DEFLATE, 0, DATE),
      u32(crc32(data), compressed.length, data.length),
      u16(name.length, 0),
    ]);
    const local = Buffer.concat([u32(LOCAL_HEADER), common, name, compressed]);

    locals.push(local);
    // Los ceros: sin comentario, en el disco 0 y sin atributos.
    directory.push(u32(CENTRAL_HEADER), u16(VERSION), common, u16(0, 0, 0), u32(0, offset), name);
    offset += local.length;
  }

  const central = Buffer.concat(directory);

  return Buffer.concat([
    ...locals,
    central,
    u32(END_OF_DIRECTORY),
    u16(0, 0, files.length, files.length),
    u32(central.length, offset),
    u16(0),
  ]);
}
