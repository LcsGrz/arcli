import { errorText } from '../../lib/files/file-error';
import { issuerLabel, runIssuer } from '../../lib/identity/run-issuer';
import { checkNewIssuer } from '../../modules/config/add-issuer';
import { setIssuerAlias } from '../../modules/config/issuer-alias';
import type { Issuer, SavedIssuers } from '../../modules/config/issuers';
import {
  formatAddedIssuerAsText,
  formatIssuerAliasAsText,
  formatIssuersAsText,
} from '../../modules/config/issuers.presenter';
import { listMissingSetupKeys, resolveActiveEnvironment } from '../../modules/interactive/config-fields';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { addAndDescribeIssuer, describeIssuers, issuersContext } from '../commands/issuers.action';
import { readIssuerConfigIfPossible } from '../config-service';
import type { GlobalCliOptions } from '../types';

import { equivalentCommandPanel } from './equivalent-command-panel';
import { askTextStep, chooseStep, confirm } from './prompts';
import { runOptionMenu } from './saved-list-menu';

/*
 * Los CUIT en el asistente: "Cambiar de CUIT" del menú y "Tus CUIT" de Configuración. Acá solo se elige: el cambio lo hace
 * `runInteractiveMode`, después de soltar todo lo del anterior. Eliminar no está: se muestra el comando.
 */

/** El CUIT al que hay que pasar. */
export interface IssuerChoice {
  readonly alias?: string;
  readonly cuit: string;
  /** `estudio (30-70996581-2)`. */
  readonly label: string;
}

type ListedIssuers = ReturnType<typeof describeIssuers>['issuers'];

const choiceOf = ({ alias, cuit }: Issuer, name: string | undefined): IssuerChoice => ({
  alias,
  cuit,
  label: issuerLabel({ alias, cuit, name }),
});

/** Con cuál trabaja esta sesión: si se abrió con `--emisor` puede no ser el que está en uso. */
const sessionCuit = (configured: SavedIssuers | undefined) => runIssuer()?.cuit ?? configured?.inUse;

function describeChoice(cuit: string, current: string | undefined, options: GlobalCliOptions): string | undefined {
  if (cuit === current) {
    return 'El que estás usando';
  }

  const config = readIssuerConfigIfPossible(cuit);

  if (!config) {
    return 'Su configuración no se puede leer';
  }

  return listMissingSetupKeys(config, resolveActiveEnvironment(config, options)).length > 0
    ? 'Le faltan datos para facturar'
    : undefined;
}

/** La lista de los CUIT para elegir con cuál seguir; `undefined` al volver o al elegir el que ya está. */
export async function chooseIssuerToUse(options: GlobalCliOptions): Promise<IssuerChoice | undefined> {
  const context = issuersContext();
  const { issuers } = describeIssuers(context);
  const current = sessionCuit(context.configured);
  const choice = await chooseStep<string>(
    '¿Con qué CUIT trabajamos?',
    issuers.map(({ alias, cuit, name }) => ({
      description: describeChoice(cuit, current, options),
      name: issuerLabel({ alias, cuit, name }),
      value: cuit,
    })),
    current,
  );
  const chosen = issuers.find(({ cuit }) => cuit === choice);

  return chosen && chosen.cuit !== current ? choiceOf(chosen, chosen.name) : undefined;
}

function showIssuers(): void {
  const context = issuersContext();
  const { issuers, kept } = describeIssuers(context);
  const current = sessionCuit(context.configured);
  const session = issuers.find(({ cuit }) => cuit === current);

  // Sin los avisos del comando: son de `ARCLI_EMISOR`, que ya no elige si se cambió acá adentro.
  writeTerminalOutput(formatIssuersAsText(issuers, kept, []));

  if (session && !session.inUse) {
    writeTerminalOutput(noticePanel(`En esta sesión facturás con ${issuerLabel(session)}.`, 'info'));
  }

  if (issuers.length > 1) {
    writeTerminalOutput(noticePanel('Para eliminar uno: `arcli emisores eliminar <alias|CUIT>`.', 'muted'));
  }
}

/** `true` si lo escrito pasa las reglas de `agregar`; si no, el error que se ve. */
function checkNew(configured: SavedIssuers, input: Issuer): string | true {
  try {
    checkNewIssuer(configured, input);

    return true;
  } catch (error) {
    return errorText(error);
  }
}

/** El CUIT y el alias del que se suma; BACK con Esc en el CUIT. */
async function askNewIssuer(configured: SavedIssuers): Promise<Back | Issuer> {
  for (;;) {
    const cuit = await askTextStep('CUIT que querés agregar:', {
      validate: (value) => checkNew(configured, { cuit: value }),
    });

    if (cuit === BACK) {
      return BACK;
    }

    const alias = await askTextStep('Alias para reconocerlo (opcional, Enter lo saltea):', {
      validate: (value) => !value.trim() || checkNew(configured, { alias: value, cuit }),
    });

    if (alias !== BACK) {
      return checkNewIssuer(configured, { alias: alias.trim() || undefined, cuit });
    }
  }
}

/** Suma un CUIT y ofrece pasar a él: ahí se le cargan el certificado y el punto de venta. */
async function addIssuerFlow(): Promise<IssuerChoice | undefined> {
  const context = issuersContext();

  // Sin ninguno cargado no hay a quién sumarle otro: el primero va en la configuración.
  if (!context.configured) {
    showIssuers();

    return undefined;
  }

  const input = await askNewIssuer(context.configured);

  if (input === BACK) {
    return undefined;
  }

  // Antes de sumarlo: el aviso de "seguís facturando con" es el de la sesión, que puede no ser el que está en uso.
  const using = sessionCuit(context.configured);
  const { current, detail, recovered } = await addAndDescribeIssuer(context, input);
  const session = context.configured.issuers.find((issuer) => issuer.cuit === using);
  const { alias, cuit, name } = detail.issuer;
  const added = choiceOf({ alias, cuit }, name);

  writeTerminalOutput(formatAddedIssuerAsText(detail, session ?? current, recovered));
  writeTerminalOutput(
    equivalentCommandPanel(`arcli emisores agregar ${cuit}${alias === undefined ? '' : ` --alias ${alias}`}`),
  );

  return (await confirm(`¿Pasamos a trabajar con ${added.label}?`, 'Sí, cambiar a ese', 'No, seguir como estaba'))
    ? added
    : undefined;
}

async function aliasFlow(issuers: ListedIssuers): Promise<void> {
  const choice = await chooseStep<string>(
    '¿A cuál le ponemos alias?',
    issuers.map(({ alias, cuit, name }) => ({ name: issuerLabel({ alias, cuit, name }), value: cuit })),
    runIssuer()?.cuit,
  );
  const chosen = issuers.find(({ cuit }) => cuit === choice);

  if (!chosen) {
    return;
  }

  const answer = await askTextStep(`Alias${chosen.alias === undefined ? '' : ' ("-" para sacarlo)'}:`, {
    defaultValue: chosen.alias,
  });

  if (answer === BACK || !answer.trim()) {
    return;
  }

  const alias = answer.trim() === '-' ? undefined : answer.trim();

  writeTerminalOutput(formatIssuerAliasAsText(setIssuerAlias(issuersContext().files, chosen.cuit, alias)));
  writeTerminalOutput(equivalentCommandPanel(`arcli emisores alias ${chosen.cuit} ${alias ?? '--sin-alias'}`));
}

type IssuersOption = 'agregar' | 'alias' | 'cambiar' | 'ver';

/** "Tus CUIT" de Configuración; devuelve el CUIT al que hay que pasar, si se eligió uno. */
export async function runIssuersMenu(options: GlobalCliOptions): Promise<IssuerChoice | undefined> {
  let next: IssuerChoice | undefined;

  await runOptionMenu<IssuersOption>(
    'Tus CUIT',
    () => {
      // Con uno solo no hay entre cuáles elegir ni para qué un alias.
      const several = (issuersContext().configured?.issuers.length ?? 0) > 1;

      return [
        { description: 'Los configurados y cuál está en uso', name: 'Ver la lista', value: 'ver' },
        ...(several
          ? [{ description: 'Elegir con cuál trabajar', name: 'Cambiar de CUIT', value: 'cambiar' as const }]
          : []),
        { description: 'Para facturar también con otro', name: 'Agregar otro CUIT', value: 'agregar' },
        ...(several
          ? [{ description: 'Un nombre corto para reconocerlo', name: 'Poner un alias', value: 'alias' as const }]
          : []),
      ];
    },
    async (option) => {
      if (option === 'ver') showIssuers();
      if (option === 'cambiar') next = await chooseIssuerToUse(options);
      if (option === 'agregar') next = await addIssuerFlow();
      if (option === 'alias') await aliasFlow(describeIssuers(issuersContext()).issuers);

      return next !== undefined;
    },
  );

  return next;
}
