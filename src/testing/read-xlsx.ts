import { crc32, inflateRawSync } from 'node:zlib';

/* Lee un `.xlsx` de los que escribe ARCLI, para mirar en los tests qué quedó en cada celda. */

/** Los archivos del ZIP, por el directorio del final, que es por donde lo lee un programa. */
export function unzip(zip: Buffer): Readonly<Record<string, string>> {
  const end = zip.length - 22;
  const files: Record<string, string> = {};
  let entry = zip.readUInt32LE(end + 16);

  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const nameLength = zip.readUInt16LE(entry + 28);
    const name = zip.toString('utf8', entry + 46, entry + 46 + nameLength);
    const local = zip.readUInt32LE(entry + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    const data = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(entry + 20)));

    if (crc32(data) !== zip.readUInt32LE(entry + 16) || data.length !== zip.readUInt32LE(entry + 24)) {
      throw new Error(`${name}: el tamaño o el CRC no son los del contenido`);
    }

    files[name] = data.toString();
    entry += 46 + nameLength;
  }

  return files;
}

const unescape = (text: string) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** Cada celda con el formato con que se ve: `importe 1210.1`, `fecha 46082`, `texto 30712222227`. */
const FORMATS: Readonly<Record<string, string>> = {
  0: 'número',
  10: 'porcentaje',
  164: 'fecha',
  4: 'importe',
  49: 'texto',
};

/** Las filas de la hoja, cada una con sus celdas por referencia (`B2`). Una vacía no está. */
export function readSheet(xlsx: Uint8Array): ReadonlyArray<Readonly<Record<string, string>>> {
  const files = unzip(Buffer.from(xlsx));
  const [, formats = ''] = /<cellXfs[^>]*>(.*)<\/cellXfs>/.exec(files['xl/styles.xml'] ?? '') ?? [];
  const styles = [...formats.matchAll(/numFmtId="(\d+)"/g)].map(([, id = '']) => FORMATS[id]);

  return [...(files['xl/worksheets/sheet1.xml'] ?? '').matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map(([, row = '']) =>
    Object.fromEntries(
      [
        ...row.matchAll(
          /<c r="([A-Z]+\d+)" s="(\d+)"(?: t="inlineStr")?>(?:<is><t[^>]*>(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/gs,
        ),
      ].map(([, reference = '', style = '', text, value]) => [
        reference,
        `${styles[Number(style)]} ${text === undefined ? value : unescape(text)}`,
      ]),
    ),
  );
}
