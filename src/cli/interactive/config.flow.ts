import { Separator } from '@inquirer/core';

import { DOCS_SITE_URL } from '../../lib/links';
import { formatBytes } from '../../lib/numbers/format-bytes';
import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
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
import { listBankAccounts } from '../../modules/config/bank-accounts';
import {
  configDefaultText,
  type ConfigPathSnapshot,
  formatConfigAsText,
  formatConfigDoctorAsText,
  formatConfigValue,
} from '../../modules/config/config.presenter';
import {
  type ArcliConfig,
  type ArcliEnvironment,
  formatEnvironmentLabel,
  MCP_CHAT_WARNING,
  PDF_BROWSER_DEPRECATION_WARNING,
} from '../../modules/config/config.schemas';
import { CONFIG_SECTIONS } from '../../modules/config/config.sections';
import type { ConfigService } from '../../modules/config/config.service';
import { buildConfigDoctorReport } from '../../modules/config/config-doctor';
import type { ConfigPublicKey } from '../../modules/config/config-key-table';
import { configFilePath } from '../../modules/config/config-store';
import { informedCbuWarning } from '../../modules/config/pdf-account';
import { formatDesktopShortcutAsText } from '../../modules/desktop-shortcut/desktop-shortcut.presenter';
import { createDesktopShortcut, currentDesktopShortcutEnvironment } from '../../modules/desktop-shortcut/installer';
import {
  CONFIG_FIELDS,
  type ConfigField,
  getConfigField,
  resolveActiveEnvironment,
  withSavedAccounts,
} from '../../modules/interactive/config-fields';
import { changesArcaAccess } from '../../modules/interactive/config-lists';
import { inspectProductionCredentials } from '../../modules/interactive/production-credentials';
import { BACK, type Back, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { nodeLocalFiles } from '../../services/files/local-files';
import { hasOldPdfPlugin, readOldPdfPlugin, removeOldPdfPlugin } from '../../services/pdf/old-pdf-plugin';
import { installedArcli } from '../../services/process/installed-arcli';
import { runCommand } from '../../services/process/run-command';
import {
  attentionNoticesPanel,
  attentionPanel,
  bold,
  noticePanel,
  productionBanner,
  uiSymbol,
  writeTerminalOutput,
} from '../../ui';
import { buildRuntimeChecks } from '../commands/config.action';
import { oldPdfPluginPath, withConfigService } from '../config-service';
import { confirmChange } from '../confirm-below';
import { dataDirectory } from '../data-directory';
import type { GlobalCliOptions } from '../types';

import { actionChoice } from './action-choice';
import { runBankAccountsMenu } from './bank-accounts.flow';
import { runCertificateMenu, runGenerateCertificate } from './certificate.flow';
import { type ConfigFieldLists, configFieldLists } from './config-lists';
import { runEmailMenu } from './email.flow';
import { type IssuerChoice, runIssuersMenu } from './issuers.flow';
import { runLocalDataMenu } from './local-data.flow';
import { markIfNew } from './new-mark';
import { askTextStep, type Choice, chooseOrTypeStep, chooseStep, confirm, fitPageSize } from './prompts';
import { runOptionMenu } from './saved-list-menu';
import { runThemesMenu } from './themes.flow';
import { validateConfigKey } from './validate-config-key';

/** `--produccion` o `--testing` de `arcli interactivo`: la configuracion guiada pide el certificado de ese entorno. */
type EnvironmentFlags = Pick<GlobalCliOptions, 'produccion' | 'testing'>;

// Symbols, no textos: un valor escrito no puede confundirse con "Borrar" o "Dejar sin configurar".
const CLEAR = Symbol('borrar');
const KEEP = Symbol('mantener');
/** Las claves que se eligen de una lista de datos (tipos de ARCA), que se filtra escribiendo. */
const DATA_LIST_FIELDS: ReadonlySet<ConfigPublicKey> = new Set(['alicuota', 'ivaReceptor']);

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

/** Con la config validada antes: una rota frena antes de escribir. */
function withInitializedConfig<T>(run: (service: ConfigService) => T): T {
  return withConfigService((service) => {
    service.getConfig();

    return run(service);
  });
}

function readConfig(): ArcliConfig {
  return withConfigService((service) => service.getConfig());
}

/** La config y sus carpetas, para mostrar cada dato como `arcli config`. */
function readConfigView(): { readonly config: ArcliConfig; readonly paths: ConfigPathSnapshot } {
  return withConfigService((service) => {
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
      `${field.label}`,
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
        validate: (text) => validateConfigKey(field.key, text),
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
          description: field.hint,
          name: field.choiceLabels?.[choice] ?? choice,
          value: choice,
        })),
        ...(current && !options.required ? [{ name: texts.clear, value: CLEAR } as const] : []),
        ...(!current && !options.required ? [{ name: texts.keep, value: KEEP } as const] : []),
      ],
      current,
      undefined,
      // La condición frente al IVA y la alícuota son tipos de ARCA: se filtran escribiendo. El resto, botones.
      { filter: DATA_LIST_FIELDS.has(field.key) },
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
    const answer = await askTextStep(`${field.label}${hint ? ` (${hint})` : ''}`, {
      defaultValue: current,
      validate: (text) => {
        if (canClear && text.trim() === '-') {
          return true;
        }

        if (!text.trim()) {
          return options.required ? 'Este dato es obligatorio.' : true;
        }

        return validateConfigKey(field.key, normalize(text));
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
        actionChoice('check', 'Sí, tengo los archivos', 'tengo' as const, {
          description: 'Te pido la ruta del .crt y de la clave',
        }),
        actionChoice('cross', 'No, sacarlo ahora', 'sacar' as const, {
          description: 'Armamos la clave y el pedido para subir a ARCA',
        }),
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

  if (await confirm('¿Cargamos también los datos del emisor para el PDF?', 'Sí', 'Ahora no')) {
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

/** Los datos agrupados por seccion, en el mismo orden que `arcli config`, con un titulo arriba de cada una. */
function fieldChoicesBySection(config: ArcliConfig, paths: ConfigPathSnapshot): Array<Choice<ConfigField> | Separator> {
  const sections = CONFIG_SECTIONS.map((section) => ({
    fields: section.keys.flatMap((key) => CONFIG_FIELDS.filter((field) => field.key === key)),
    label: section.label,
  })).filter((section) => section.fields.length > 0);

  return sections.flatMap((section, index) => [
    ...(index > 0 ? [new Separator(' ')] : []),
    new Separator(bold(section.label)),
    ...section.fields.map((field) => ({
      description: formatConfigValue(field.key, config, paths),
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

    // El tema se mira antes de elegirlo: su pantalla, la misma que "Temas de colores" de Configuración.
    if (field.key === 'tema') {
      await runThemesMenu();
      continue;
    }

    // Las cuentas bancarias son una lista: su pantalla, la misma que "Cuentas bancarias" de Configuración.
    if (field.key === 'cuenta') {
      await runBankAccountsMenu();
      continue;
    }

    if (field.key === 'pdfCuenta' && config.pdfCuenta === undefined && listBankAccounts(config).accounts.length === 0) {
      writeTerminalOutput(
        noticePanel(
          `Todavía no guardaste cuentas bancarias. Agregá una en Configuración ${uiSymbol('arrow')} Cuentas bancarias y volvé para elegirla.`,
          'muted',
        ),
      );
      continue;
    }

    const result = await askField(withSavedAccounts(field, config), config, { lists });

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

      if (field.key === 'pdfNavegador' && result === 'guardado') {
        writeTerminalOutput(attentionNoticesPanel('Avisos', [PDF_BROWSER_DEPRECATION_WARNING]));
      }

      const informed =
        (field.key === 'pdfCuenta' || field.key === 'emisor.facturaA') && result === 'guardado'
          ? informedCbuWarning(saved.emisor.facturaA, saved.pdfCuenta)
          : undefined;

      if (informed) {
        writeTerminalOutput(attentionNoticesPanel('Avisos', [informed]));
      }

      if (field.key === 'mcp.confirmacion' && result === 'guardado' && saved.mcp?.confirmacion === 'chat') {
        writeTerminalOutput(attentionNoticesPanel('Avisos', [MCP_CHAT_WARNING]));
      }
    }
  }
}

/** El plugin de PDF de una versión anterior: ya no se usa, así que lo único que queda es borrarlo. */
async function removeOldPlugin(): Promise<void> {
  const { bytes = 0, path } = readOldPdfPlugin(withConfigService(oldPdfPluginPath));

  const panel = attentionPanel(
    'Plugin de PDF',
    `ARCLI ya no lo usa: genera los PDF sin él. Ocupa ${formatBytes(bytes)}, con el navegador que haya descargado.`,
  );

  if (!(await confirmChange(panel, '¿Lo borramos?', 'Sí, borrarlo', 'No, dejarlo', 'No se borró nada.'))) {
    return;
  }

  removeOldPdfPlugin(path);
  writeTerminalOutput(noticePanel('Plugin de PDF desinstalado. Los PDF se siguen generando sin él.', 'success'));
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
  | 'cuentas'
  | 'cuit'
  | 'datos'
  | 'email'
  | 'guiada'
  | 'pdf'
  | 'revisar'
  | 'temas'
  | 'ver';

/** Un error aca (por ejemplo, si no hay escritorio) lo muestra el menu de Configuracion, que sigue. */
function runDesktopShortcut(): void {
  const environment = withInitializedConfig(() =>
    currentDesktopShortcutEnvironment(configFilePath(dataDirectory()), { ...installedArcli(), run: runCommand }),
  );

  writeTerminalOutput(formatDesktopShortcutAsText(createDesktopShortcut(undefined, environment)));
}

function showConfig(): void {
  withInitializedConfig((service) => {
    const config = service.getConfig();

    writeTerminalOutput(formatConfigAsText(config, service.resolvePaths(config)));
  });
}

/** Submenu de configuracion: ver, revisar, configuracion guiada, modificar, el plugin de PDF y los datos locales. */
export async function runConfigMenu(flags: EnvironmentFlags = {}): Promise<IssuerChoice | undefined> {
  // Elegir otro CUIT sale del menú: lo de acá adentro es del anterior.
  let next: IssuerChoice | undefined;

  await runOptionMenu<ConfigOption>(
    'Configuración',
    // Una función: el plugin de PDF deja de estar en la lista después de borrarlo.
    () => [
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
        { description: 'Ver la lista, cambiar, agregar otro y ponerle un alias', name: 'Tus CUIT', value: 'cuit' },
        'varios-cuit',
      ),
      markIfNew(
        {
          description: 'Sacar, renovar o cargar el certificado',
          name: 'Certificados de ARCA',
          value: 'certificados',
        },
        'certificados',
      ),
      markIfNew(
        {
          description: 'CBU y alias de la FCE: agregar, eliminar y elegir la predeterminada',
          name: 'Cuentas bancarias',
          value: 'cuentas',
        },
        'cuentas-bancarias',
      ),
      markIfNew(
        {
          description: 'Para mandar tus comprobantes: cómo está, configurarlo y probarlo',
          name: 'Email',
          value: 'email',
        },
        'email',
      ),
      ...(hasOldPdfPlugin(withConfigService(oldPdfPluginPath))
        ? [{ description: 'Ya no se usa: ver cuánto ocupa y borrarlo', name: 'Plugin de PDF', value: 'pdf' as const }]
        : []),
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
          description: 'Los colores de ARCLI: mirarlos antes de elegir uno',
          name: 'Temas de colores',
          value: 'temas',
        },
        'temas',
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
    async (option) => {
      if (option === 'cuit') {
        next = await runIssuersMenu(flags);

        return next !== undefined;
      }

      await runConfigOption(option, flags);

      return false;
    },
    { backLabel: 'Volver al menú' },
  );

  return next;
}

async function runConfigOption(option: Exclude<ConfigOption, 'cuit'>, flags: EnvironmentFlags): Promise<void> {
  if (option === 'ver') showConfig();

  if (option === 'revisar') {
    const config = readConfig();

    writeTerminalOutput(
      formatConfigDoctorAsText(
        buildConfigDoctorReport(
          config,
          new Date(),
          nodeLocalFiles,
          buildRuntimeChecks(config),
          readOldPdfPlugin(withConfigService(oldPdfPluginPath)).bytes,
        ),
      ),
    );
  }

  if (option === 'guiada') await runGuidedSetup(flags);
  if (option === 'cambiar') await runChangeField(flags);
  if (option === 'certificados') await runCertificateMenu();
  if (option === 'cuentas') await runBankAccountsMenu();
  if (option === 'email') await runEmailMenu();
  if (option === 'pdf') await removeOldPlugin();
  if (option === 'datos') await runLocalDataMenu(flags);
  if (option === 'temas') await runThemesMenu();
  if (option === 'completado') await runCompletionMenu();
  if (option === 'acceso-directo') runDesktopShortcut();
}
