import { Separator } from '@inquirer/core';
import { join } from 'node:path';

import { AppError } from '../../lib/errors/app-error';
import { errorText, isFileSystemError } from '../../lib/files/file-error';
import { DOCS_SITE_URL } from '../../lib/links';
import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { isSameCbu } from '../../modules/billing/billing.defaults';
import {
  formatCompletionResultAsText,
  formatCompletionStateAsText,
} from '../../modules/completion/completion.presenter';
import {
  currentCompletionEnvironment,
  detectShell,
  getCompletionState,
  installCompletion,
  uninstallCompletion,
} from '../../modules/completion/installer';
import { COMPLETION_SHELLS, type CompletionShell } from '../../modules/completion/shell-scripts';
import { accountAliasRemovedWarning, cbuRemovalWarning } from '../../modules/config/cbu-alias-change';
import {
  configDefaultText,
  type ConfigPathSnapshot,
  formatConfigAsText,
  formatConfigDoctorAsText,
  formatConfigValue,
} from '../../modules/config/config.presenter';
import { type ArcliConfig, type ArcliEnvironment, formatEnvironmentLabel } from '../../modules/config/config.schemas';
import { CONFIG_SECTIONS } from '../../modules/config/config.sections';
import { type ConfigService, validateConfigValue } from '../../modules/config/config.service';
import { buildConfigDoctorReport } from '../../modules/config/config-doctor';
import type { ConfigPublicKey } from '../../modules/config/config-key-table';
import { formatDesktopShortcutAsText } from '../../modules/desktop-shortcut/desktop-shortcut.presenter';
import { createDesktopShortcut, currentDesktopShortcutEnvironment } from '../../modules/desktop-shortcut/installer';
import {
  CONFIG_FIELDS,
  type ConfigField,
  getConfigField,
  resolveActiveEnvironment,
} from '../../modules/interactive/config-fields';
import { changesArcaAccess } from '../../modules/interactive/config-lists';
import { inspectProductionCredentials } from '../../modules/interactive/production-credentials';
import { validateCbu, validateOptionalCbuAlias } from '../../modules/interactive/validators';
import { BACK, type Back, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { formatPdfPluginStatusAsText } from '../../modules/pdf/pdf.presenter';
import { nodeLocalFiles } from '../../services/files/local-files';
import { PdfPlugin } from '../../services/pdf/pdf-plugin';
import { bold, literal, noticePanel, productionBanner, uiSymbol, withIcon, writeTerminalOutput } from '../../ui';
import { buildRuntimeChecks } from '../commands/config.command';
import { type Synchronous, withConfigService } from '../config-service';
import { startSpinner } from '../spinner';
import type { GlobalCliOptions } from '../types';

import { runCertificateMenu, runGenerateCertificate } from './certificate.flow';
import { type ConfigFieldLists, configFieldLists } from './config-lists';
import { runLocalDataMenu } from './local-data.flow';
import { markIfNew } from './new-mark';
import { askTextStep, type Choice, chooseOne, chooseOrTypeStep, chooseStep, confirm, fitPageSize } from './prompts';
import { showAssistantError } from './show-assistant-error';
import { SKIP_HINT, skipAndRemoveHint } from './text-hints';

/** `--produccion` o `--testing` de `arcli interactivo`: la configuracion guiada pide el certificado de ese entorno. */
type EnvironmentFlags = Pick<GlobalCliOptions, 'produccion' | 'testing'>;

// Symbols, no textos: un valor escrito no puede confundirse con "Borrar" o "Dejar sin configurar".
const CLEAR = Symbol('borrar');
const KEEP = Symbol('mantener');

/**
 * Lo que pide la configuracion guiada, en orden. Los primeros cuatro son obligatorios para emitir; el certificado y la
 * clave son los del entorno en que se va a emitir.
 */
function guidedKeys(environment: ArcliEnvironment): readonly ConfigPublicKey[] {
  return ['cuit', `cert.${environment}`, `key.${environment}`, 'puntoVenta', 'concepto', 'ivaReceptor'];
}

function requiredGuidedKeys(environment: ArcliEnvironment): readonly ConfigPublicKey[] {
  return ['cuit', `cert.${environment}`, `key.${environment}`, 'puntoVenta'];
}
const ISSUER_KEYS: readonly ConfigPublicKey[] = [
  'emisor.razonSocial',
  'emisor.domicilio',
  'emisor.inicioActividades',
  'emisor.iibb',
];

function withInitializedConfig<T>(run: (service: ConfigService) => Synchronous<T>): Synchronous<T> {
  return withConfigService<T>((service) => {
    service.ensureInitialized();

    return run(service);
  });
}

function readConfig(): ArcliConfig {
  return withInitializedConfig((service) => service.getConfig());
}

/** La config y sus carpetas, para mostrar cada dato como `arcli config`. */
function readConfigView(): { readonly config: ArcliConfig; readonly paths: ConfigPathSnapshot } {
  return withInitializedConfig((service) => {
    const config = service.getConfig();

    return { config, paths: service.resolvePaths(config) };
  });
}

/**
 * Las opciones para no guardar nada o borrar lo guardado, y el `-` de lo que se escribe: con un valor por defecto,
 * dicen cuál es; sin uno, que queda sin configurar.
 */
function clearTexts(field: ConfigField, config: ArcliConfig) {
  const byDefault = configDefaultText(
    field.key,
    withInitializedConfig((service) => service.resolvePaths(config)),
  );

  return byDefault === undefined
    ? { clear: 'Borrar (queda sin configurar)', dash: '"-" para borrar', keep: 'Dejar sin configurar' }
    : {
        clear: `Volver al de por defecto (${byDefault})`,
        dash: '"-" para volver al de por defecto',
        keep: `Dejar el de por defecto (${byDefault})`,
      };
}

function validate(key: ConfigPublicKey, value: string): string | true {
  try {
    validateConfigValue(key, value, nodeLocalFiles);

    return true;
  } catch (error) {
    return errorText(error);
  }
}

/**
 * Pregunta un dato y lo guarda en el momento, asi cortar a mitad no pierde lo respondido.
 * Devuelve BACK, o si se guardo, borro o dejo como estaba.
 */
async function askField(
  field: ConfigField,
  config: ArcliConfig,
  options: {
    readonly lists?: ConfigFieldLists;
    readonly required?: boolean;
  } = {},
): Promise<'borrado' | 'guardado' | 'sin-cambios' | typeof BACK> {
  const current = field.read(config);
  const list = await (options.lists ?? configFieldLists()).of(field, current);
  const texts = clearTexts(field, config);
  let value: string | typeof CLEAR;

  if (list) {
    // De la lista o escrito (TUI-35, TUI-39): un valor propio guardado arranca escrito, y Enter lo deja. Sin valor
    // guardado arranca en "Dejar sin configurar" (o el de por defecto): Enter no guarda la primera fila.
    const answer = await chooseOrTypeStep<string | typeof CLEAR | typeof KEEP>(
      `${field.label}:`,
      [
        ...list.rows,
        ...(current && !options.required ? [{ label: texts.clear, value: CLEAR } as const] : []),
        ...(!current && !options.required ? [{ label: texts.keep, value: KEEP } as const] : []),
      ],
      {
        header: list.header,
        help: list.help,
        parse: (text) => text,
        preferTyped: list.preferTyped,
        previous: current ? list.previous(current) : options.required ? undefined : KEEP,
        validate: (text) => validate(field.key, text),
      },
    );

    if (answer === BACK) {
      return BACK;
    }

    // Una de la lista que es lo mismo que lo guardado ("Contado" y `contado`, DOL y USD) no lo cambia.
    if (
      answer === undefined ||
      answer === KEEP ||
      (typeof answer === 'string' && current && list.same(answer, current))
    ) {
      return 'sin-cambios';
    }

    value = answer;
  } else if (field.choices) {
    const customCurrentChoice =
      current && !field.choices.includes(current) ? [{ name: `Mantener: ${current}`, value: current }] : [];
    const answer = await chooseStep<string | typeof CLEAR | typeof KEEP>(
      `${field.label}:`,
      [
        ...customCurrentChoice,
        ...field.choices.map((choice) => ({
          name: field.choiceLabels?.[choice] ?? choice,
          value: choice,
        })),
        ...(current && !options.required ? [{ name: texts.clear, value: CLEAR } as const] : []),
        ...(!current && !options.required ? [{ name: texts.keep, value: KEEP } as const] : []),
      ],
      current,
    );

    if (answer === BACK) {
      return BACK;
    }

    if (answer === KEEP) {
      return 'sin-cambios';
    }

    value = answer;
  } else {
    // Con un valor actual, Enter lo deja igual (es el default del prompt); "-" lo borra (o vuelve al de por defecto).
    const canClear = !options.required && Boolean(current);
    // Un archivo o carpeta arrastrado a la terminal llega entre comillas o con espacios escapados, como en Certificados.
    const normalize = (text: string) => (field.path ? normalizeDroppedPath(text, process.platform) : text);
    const hint = [
      field.hint,
      field.path ? `podés arrastrar ${field.path === 'carpeta' ? 'la carpeta' : 'el archivo'}` : undefined,
      canClear ? texts.dash : undefined,
    ]
      .filter(Boolean)
      .join(', ');
    const answer = await askTextStep(`${field.label}${hint ? ` (${hint})` : ''}:`, {
      defaultValue: current,
      validate: (text) => {
        if (canClear && text.trim() === '-') {
          return true;
        }

        if (!text.trim()) {
          return options.required ? 'Este dato es obligatorio.' : true;
        }

        return validate(field.key, normalize(text));
      },
    });

    if (answer === BACK) {
      return BACK;
    }

    if (!answer.trim()) {
      return 'sin-cambios';
    }

    value = canClear && answer.trim() === '-' ? CLEAR : normalize(answer);
  }

  if (value === CLEAR) {
    withInitializedConfig((service) => service.unsetValue(field.key));

    return 'borrado';
  }

  if (value === current) {
    return 'sin-cambios';
  }

  withInitializedConfig((service) => service.setValue(field.key, value));

  return 'guardado';
}

interface AccountState {
  readonly alias?: string;
  /** Vacio, se deja como esta; "-" borra la cuenta, si hay algo guardado. */
  readonly cbu?: string;
}

/**
 * La cuenta, en dos pasos: el CBU y su alias, con los guardados propuestos. Con otro CBU, Enter en el alias lo omite y
 * borra el guardado, como `config establecer cuenta <CBU>`. Se guardan juntos al final: Esc no deja nada a medias.
 */
async function askAccount(config: ArcliConfig): Promise<'borrado' | 'guardado' | 'sin-cambios' | typeof BACK> {
  const { aliasCbu, cbu: savedCbu } = config;
  const canClear = Boolean(savedCbu ?? aliasCbu);
  const isClear = (text: string | undefined) => canClear && text?.trim() === '-';
  // El alias guardado es de este CBU: se propone. Con otro, se borra.
  const keptAlias = (cbu: string | undefined) => (isSameCbu(cbu, savedCbu) ? aliasCbu : undefined);
  const steps: Array<WizardStep<AccountState>> = [
    {
      name: 'cbu',
      run: async (_state, { previous }) => {
        const cbu = await askTextStep(`CBU (22 dígitos${canClear ? ', "-" para borrar la cuenta' : ''}):`, {
          defaultValue: savedCbu,
          previousAnswer: previous?.cbu,
          validate: (text) => (!text.trim() || isClear(text) ? true : validateCbu(text)),
        });

        return cbu === BACK ? BACK : { cbu: cbu.trim() };
      },
    },
    {
      name: 'alias',
      dependsOn: ['cbu'],
      run: async ({ cbu }, { previous }) => {
        const kept = keptAlias(cbu);
        const alias = await askTextStep(`Alias del CBU${kept ? ' ("-" para borrar)' : ''}:`, {
          defaultValue: kept,
          hint: kept ? undefined : aliasCbu ? skipAndRemoveHint(aliasCbu) : SKIP_HINT,
          previousAnswer: previous?.alias,
          validate: (text) => (kept && text.trim() === '-' ? true : validateOptionalCbuAlias(text)),
        });

        return alias === BACK ? BACK : { alias: alias.trim() === '-' ? undefined : alias.trim() || kept };
      },
      skip: ({ cbu }) => !cbu || isClear(cbu),
    },
  ];
  const answer = await runWizard(steps, {});

  if (!answer) {
    return BACK;
  }

  const { alias, cbu } = answer;

  if (isClear(cbu)) {
    withInitializedConfig((service) => service.unsetValue('cuenta'));

    const removed = cbuRemovalWarning(config);

    if (removed) {
      writeTerminalOutput(noticePanel(removed, 'warning'));
    }

    return 'borrado';
  }

  const isSame = isSameCbu(cbu, savedCbu);

  if (!cbu || (isSame && alias === aliasCbu)) {
    return 'sin-cambios';
  }

  withInitializedConfig((service) => service.setValue('cuenta', cbu, alias));

  if (isSame && !alias) {
    return 'borrado';
  }

  const warning = alias ? undefined : accountAliasRemovedWarning(config);

  if (warning) {
    writeTerminalOutput(noticePanel(warning, 'warning'));
  }

  return 'guardado';
}

interface GuidedState {
  /** El certificado se saco desde el paso: la clave ya quedo configurada (o pendiente), no se pide. */
  readonly certificateFromArca?: boolean;
}

/** Sin certificado del entorno, ofrece sacarlo en el momento en lugar de pedir la ruta de uno que no existe. */
async function askCertificate(environment: ArcliEnvironment, required: boolean): Promise<Back | GuidedState> {
  if (!readConfig().cert[environment]) {
    const choice = await chooseStep<'sacar' | 'tengo'>(
      `¿Ya tenés el certificado de ${formatEnvironmentLabel(environment)} de ARCA?`,
      [
        // Las dos siguen con otras preguntas: sin íconos (UI-49).
        { description: 'Te pido la ruta del .crt y de la clave', name: 'Sí, tengo los archivos', value: 'tengo' },
        {
          description: 'Armamos la clave y el pedido para subir a ARCA',
          name: 'No, sacarlo ahora',
          value: 'sacar',
        },
      ],
    );

    if (choice === BACK) {
      return BACK;
    }

    if (choice === 'sacar') {
      writeTerminalOutput(
        noticePanel(
          `Vas a tener que entrar a la web de ARCA con tu Clave Fiscal. Podés cerrar ARCLI cuando quieras: el pedido queda guardado y lo retomás en Configuración ${uiSymbol('arrow')} Certificados de ARCA.`,
          'info',
        ),
      );

      const result = await runGenerateCertificate(environment);

      return result === BACK ? BACK : { certificateFromArca: true };
    }
  }

  const result = await askField(getConfigField(`cert.${environment}`), readConfig(), { required });

  return result === BACK ? BACK : { certificateFromArca: false };
}

function fieldSteps(
  keys: readonly ConfigPublicKey[],
  required: readonly ConfigPublicKey[],
  environment: ArcliEnvironment = 'testing',
  // Las listas que consultan ARCA (los puntos de venta), con el entorno de `arcli interactivo --produccion` o `--testing`.
  flags: EnvironmentFlags = {},
): Array<WizardStep<GuidedState>> {
  return keys.map((key) => ({
    name: key,
    run: async () => {
      if (key === `cert.${environment}`) {
        return askCertificate(environment, required.includes(key));
      }

      // Una lista por pregunta: el certificado de un paso anterior puede haber cambiado con que se consulta ARCA.
      const result = await askField(getConfigField(key), readConfig(), {
        lists: configFieldLists(flags),
        required: required.includes(key),
      });

      return result === BACK ? BACK : {};
    },
    skip: (state: GuidedState) => key === `key.${environment}` && state.certificateFromArca === true,
  }));
}

/**
 * Configuracion guiada: lo minimo para emitir, los defaults mas usados y, si se quiere, los datos del PDF. El
 * certificado es el del entorno activo (la config, o `--produccion`/`--testing` de `arcli interactivo`).
 */
export async function runGuidedSetup(flags: EnvironmentFlags = {}): Promise<void> {
  const environment = resolveActiveEnvironment(readConfig(), flags);
  const environmentLabel = formatEnvironmentLabel(environment);

  writeTerminalOutput(
    noticePanel(
      `Vamos a dejar todo listo para emitir. Si todavía no tenés certificado, en el paso del certificado lo sacamos juntos. Las guías, con capturas de ARCA, están en ${DOCS_SITE_URL}`,
      'info',
    ),
  );

  const completed = await runWizard(
    fieldSteps(guidedKeys(environment), requiredGuidedKeys(environment), environment, flags),
    {},
  );

  if (!completed) {
    writeTerminalOutput(noticePanel('Configuración guiada cancelada. Lo ya respondido quedó guardado.', 'muted'));

    return;
  }

  // Sigue con otras preguntas: sin íconos (UI-49).
  if (
    await confirm('¿Cargamos también los datos del emisor para el PDF?', 'Sí', 'Ahora no', undefined, {
      icons: { no: null, yes: null },
    })
  ) {
    await runWizard(fieldSteps(ISSUER_KEYS, []), {});
  }

  // Con "lo cargo después" el certificado queda pendiente: decir que ya se puede emitir seria falso.
  const config = readConfig();

  writeTerminalOutput(
    !config.cert[environment] || !config.key[environment]
      ? noticePanel(
          `Configuración guardada, pero falta cargar el certificado de ${environmentLabel}. Cuando lo bajes de ARCA, entrá a Configuración ${uiSymbol('arrow')} Certificados de ARCA ${uiSymbol('arrow')} Cargar el certificado (.crt).`,
          'warning',
        )
      : noticePanel(`Configuración guardada. Ya podés emitir en ${environmentLabel}.`, 'success'),
  );
}

/**
 * Los datos agrupados por seccion, en el mismo orden que `arcli config`, con un titulo arriba de cada una.
 *
 * @internal Exportado para los tests.
 */
export function fieldChoicesBySection(
  config: ArcliConfig,
  paths: ConfigPathSnapshot,
): Array<Choice<ConfigField> | Separator> {
  const sections = CONFIG_SECTIONS.map((section) => ({
    fields: section.keys.flatMap((key) => CONFIG_FIELDS.filter((field) => field.key === key)),
    label: section.label,
  })).filter((section) => section.fields.length > 0);

  return sections.flatMap((section, index) => [
    ...(index > 0 ? [new Separator(' ')] : []),
    new Separator(bold(section.label)),
    ...section.fields.map((field) => ({
      description: literal(formatConfigValue(field.key, config, paths)),
      name: field.label,
      value: field,
    })),
  ]);
}

/**
 * Lista de datos por seccion; despues de cambiar uno (o volver) se muestra de nuevo, hasta "Volver". La tabla de
 * actividades de WSFEX se consulta en el entorno activo una vez, y de nuevo si se cambia el entorno o un certificado.
 */
async function runChangeField(flags: EnvironmentFlags): Promise<void> {
  const lists = configFieldLists(flags);
  const messages = { borrado: 'Dato borrado.', guardado: 'Guardado.', 'sin-cambios': 'Sin cambios.' } as const;
  let lastField: ConfigField | undefined;

  for (;;) {
    const { config, paths } = readConfigView();
    const choices = fieldChoicesBySection(config, paths);
    const field = await chooseStep<ConfigField>(
      '¿Qué querés modificar?',
      choices,
      lastField,
      fitPageSize(choices.length),
    );

    if (field === BACK) {
      return;
    }

    lastField = field;

    const result = field.key === 'cuenta' ? await askAccount(config) : await askField(field, config, { lists });

    if ((result === 'guardado' || result === 'borrado') && changesArcaAccess(field.key)) {
      lists.reset();
    }

    if (result === BACK) {
      continue;
    }

    const { config: saved, paths: savedPaths } = readConfigView();
    // Un dato con valor por defecto no queda vacío: dice a cuál volvió, como la opción que lo borró.
    const restored = result === 'borrado' ? configDefaultText(field.key, savedPaths) : undefined;

    if (field.key === 'entorno' && result === 'guardado' && saved.entornoPorDefecto === 'produccion') {
      writeTerminalOutput(
        productionBanner({
          ...inspectProductionCredentials(saved, new Date(), nodeLocalFiles),
          sessionInTesting: resolveActiveEnvironment(saved, flags) === 'testing',
        }),
      );
    } else {
      writeTerminalOutput(
        noticePanel(
          restored === undefined ? messages[result] : `Volvió al de por defecto (${restored}).`,
          result === 'sin-cambios' ? 'muted' : 'success',
        ),
      );
    }
  }
}

async function runPdfPluginMenu(): Promise<void> {
  const plugin = withInitializedConfig(
    (service) =>
      new PdfPlugin({
        configuredBrowser: service.getConfig().pdfNavegador,
        path: join(service.getPluginsPath(), 'pdf'),
      }),
  );
  const status = plugin.getStatus();

  writeTerminalOutput(formatPdfPluginStatusAsText(status));

  const action = await chooseStep<'desinstalar' | 'instalar'>('¿Qué hacemos con el plugin de PDF?', [
    status.installed
      ? { description: 'Borra el plugin y el navegador descargado', name: 'Desinstalar', value: 'desinstalar' }
      : {
          description: '~160 MB, o ~360 MB si no tenés Chrome',
          name: status.installedVersion ? 'Actualizar' : 'Instalar',
          value: 'instalar',
        },
  ]);

  if (action === BACK) {
    return;
  }

  if (action === 'desinstalar') {
    plugin.uninstall();
    writeTerminalOutput(noticePanel('Plugin de PDF desinstalado.', 'success'));

    return;
  }

  const spinner = startSpinner('Instalando el plugin de PDF...');

  try {
    await plugin.install((message) => {
      if (spinner) {
        spinner.text = message;
      }
    });
  } finally {
    spinner?.stop();
  }

  writeTerminalOutput(formatPdfPluginStatusAsText(plugin.getStatus(), 'Plugin de PDF instalado'));
}

async function runCompletionMenu(): Promise<void> {
  const environment = currentCompletionEnvironment();
  const shell =
    detectShell(environment.shell) ??
    (await chooseStep<CompletionShell>(
      '¿Qué shell usás?',
      COMPLETION_SHELLS.map((name) => ({ name, value: name })),
    ));

  if (shell === BACK) {
    return;
  }

  const state = getCompletionState(shell, environment);

  writeTerminalOutput(formatCompletionStateAsText(state, environment.home));

  const action = await chooseStep<'desinstalar' | 'instalar'>('¿Qué hacemos con el autocompletado?', [
    state.installed
      ? { description: 'Lo saca del archivo de inicio del shell', name: 'Desinstalar', value: 'desinstalar' }
      : {
          description: `Completa comandos y flags con Tab; se agrega a ${state.path.replace(environment.home, '~')}`,
          name: 'Instalar',
          value: 'instalar',
        },
  ]);

  if (action === BACK) {
    return;
  }

  const result = (action === 'instalar' ? installCompletion : uninstallCompletion)(shell, environment);

  writeTerminalOutput(formatCompletionResultAsText(result, environment.home));
}

type ConfigOption =
  | 'acceso-directo'
  | 'cambiar'
  | 'certificados'
  | 'completado'
  | 'datos'
  | 'guiada'
  | 'pdf'
  | 'revisar'
  | 'ver'
  | 'volver';

/** Un error aca no corta el menu: se avisa y se puede seguir (por ejemplo, si no hay escritorio). */
async function runDesktopShortcut(): Promise<void> {
  try {
    const environment = withInitializedConfig((service) => currentDesktopShortcutEnvironment(service.getPath()));

    writeTerminalOutput(formatDesktopShortcutAsText(createDesktopShortcut(undefined, environment)));
  } catch (error) {
    if (!(error instanceof AppError) && !isFileSystemError(error)) {
      throw error;
    }

    await showAssistantError(error);
  }
}

function showConfig(): void {
  withInitializedConfig((service) => {
    const config = service.getConfig();

    writeTerminalOutput(formatConfigAsText(config, service.resolvePaths(config)));
  });
}

/** Submenu de configuracion: ver, revisar, configuracion guiada, modificar, el plugin de PDF y los datos locales. */
export async function runConfigMenu(flags: EnvironmentFlags = {}): Promise<void> {
  for (;;) {
    const option = await chooseOne<ConfigOption>(
      'Configuración',
      [
        { description: 'Todos los datos guardados, como `arcli config`', name: 'Ver configuración', value: 'ver' },
        {
          description: 'Credenciales, defaults y validación contra ARCA',
          name: 'Revisar configuración',
          value: 'revisar',
        },
        {
          description: 'CUIT, certificado, punto de venta y defaults, paso a paso',
          name: 'Configuración guiada',
          value: 'guiada',
        },
        {
          description: 'Elegís un dato, agrupado por sección, y lo cambiás',
          name: 'Modificar configuración',
          value: 'cambiar',
        },
        markIfNew(
          {
            description: 'Sacar, renovar o cargar el certificado',
            name: 'Certificados de ARCA',
            value: 'certificados',
          },
          'certificados',
        ),
        { description: 'Estado, instalar o desinstalar', name: 'Plugin de PDF', value: 'pdf' },
        markIfNew(
          {
            description: 'Dónde están tus comprobantes y clientes, sus copias y volver a una',
            name: 'Datos locales',
            value: 'datos',
          },
          'datos-locales',
        ),
        markIfNew(
          {
            description: 'Completar comandos y flags con Tab en la terminal',
            name: 'Autocompletado',
            value: 'completado',
          },
          'autocompletado',
        ),
        markIfNew(
          {
            description: 'Un ícono para abrir ARCLI con doble clic',
            name: 'Acceso directo en el escritorio',
            value: 'acceso-directo',
          },
          'acceso-directo',
        ),
      ],
      undefined,
      { back: { label: withIcon('back', 'Volver al menú'), value: 'volver' }, escapeValue: 'volver' },
    );

    if (option === 'volver') {
      return;
    }

    if (option === 'ver') showConfig();

    if (option === 'revisar') {
      const config = readConfig();

      writeTerminalOutput(
        formatConfigDoctorAsText(
          buildConfigDoctorReport(config, new Date(), nodeLocalFiles, buildRuntimeChecks(config)),
        ),
      );
    }

    if (option === 'guiada') await runGuidedSetup(flags);
    if (option === 'cambiar') await runChangeField(flags);
    if (option === 'certificados') await runCertificateMenu();
    if (option === 'pdf') await runPdfPluginMenu();
    if (option === 'datos') await runLocalDataMenu(flags);
    if (option === 'completado') await runCompletionMenu();
    if (option === 'acceso-directo') await runDesktopShortcut();
  }
}
