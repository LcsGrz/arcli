import { formatCuit } from './format-cuit';

/*
 * El CUIT con el que trabaja esta corrida. Lo elige la config al leerse (src/cli/config-service.ts) y no cambia hasta el
 * final: el que se muestra es siempre el que emite. Se pregunta acá al mostrar algo, sin pasarlo por cada familia.
 */
export interface RunIssuer {
  readonly alias?: string;
  readonly cuit: string;
  /** Si hay más de uno configurado: recién ahí se dice cuál es. */
  readonly hasOthers: boolean;
  /** La razón social de la config. */
  readonly name?: string;
}

/** Un CUIT con lo que se muestra de él. */
export type NamedIssuer = Pick<RunIssuer, 'alias' | 'cuit' | 'name'>;

let read: () => RunIssuer | undefined = () => undefined;

/** Quién lo sabe. Se llama al mostrar, porque se sabe recién al leer la config. */
export function setRunIssuer(reader: () => RunIssuer | undefined): void {
  read = reader;
}

/** También con uno solo; sin haber leído la config, o sin CUIT, `undefined`. */
export const runIssuer = (): RunIssuer | undefined => read();

/** El que hay que decir: `undefined` con un solo CUIT. */
export function shownIssuer(): RunIssuer | undefined {
  const issuer = read();

  return issuer?.hasOthers ? issuer : undefined;
}

/** `estudio (30-70996581-2)`; sin alias, con la razón social; sin ninguno, el CUIT solo. */
export function issuerLabel({ alias, cuit, name }: NamedIssuer): string {
  const known = alias ?? name;

  return known === undefined ? formatCuit(cuit) : `${known} (${formatCuit(cuit)})`;
}

interface IssuerJson {
  readonly alias: string | null;
  readonly cuit: string;
  readonly razonSocial: string | null;
}

/** El `emisor` de un `--json`, con la misma forma en todos. */
export const serializeRunIssuer = ({ alias, cuit, name }: NamedIssuer): IssuerJson => ({
  alias: alias ?? null,
  cuit,
  razonSocial: name ?? null,
});

/** El de lo que usa un solo CUIT: la clave está solo si hay más de uno. */
export function issuerJson(): { readonly emisor?: IssuerJson } {
  const issuer = shownIssuer();

  return issuer ? { emisor: serializeRunIssuer(issuer) } : {};
}
