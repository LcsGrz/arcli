import { errorText } from '../../lib/files/file-error';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { parseConfigValue } from '../../modules/config/config-value-parser';
import { BACK } from '../../modules/interactive/wizard';
import {
  type EmissionChoice,
  type EmissionConfirmationPlan,
  planEmissionConfirmation,
} from '../../modules/pdf/pdf-decision';
import { listMissingIssuerKeys } from '../../modules/pdf/pdf-issuer';
import { nodeLocalFiles } from '../../services/files/local-files';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { emailIsReady, voucherEmailWarner } from '../voucher-email';

import { wasAssistantOpened } from './output-guard';
import { askTextStep, isPromptCancellation } from './prompts';
import { readyEmailAccount } from './send-email';
import { showStepError } from './show-assistant-error';

type IssuerKey = 'cuit' | 'emisor.domicilio' | 'emisor.inicioActividades' | 'emisor.razonSocial';

const ISSUER_QUESTIONS: Record<IssuerKey, string> = {
  cuit: 'CUIT del emisor',
  'emisor.domicilio': 'Domicilio comercial del emisor',
  'emisor.inicioActividades': 'Fecha de inicio de actividades (D/MM/YYYY)',
  'emisor.razonSocial': 'Razón social o nombre del emisor',
};

export function validateConfigValue(key: IssuerKey | 'condicionVenta', value: string): string | true {
  try {
    parseConfigValue(key, value, nodeLocalFiles);

    return true;
  } catch (error) {
    return errorText(error);
  }
}

function applyIssuerValue(config: ArcliConfig, key: IssuerKey, value: string): ArcliConfig {
  const parsed = String(parseConfigValue(key, value, nodeLocalFiles));

  if (key === 'cuit') {
    return { ...config, cuit: parsed };
  }

  const field = key.slice('emisor.'.length) as 'domicilio' | 'inicioActividades' | 'razonSocial';

  return { ...config, emisor: { ...config.emisor, [field]: parsed } };
}

type IssuerAnswers = ReadonlyArray<readonly [IssuerKey, string]>;

/** Lo respondido que no se pudo guardar: vale hasta que termina la corrida, sin volver a pedirlo. */
let unsaved: IssuerAnswers = [];

/** Al cambiar de CUIT: lo respondido era del anterior. También en los tests, donde cada uno es una corrida nueva. */
export function resetUnsavedIssuer(): void {
  unsaved = [];
}

/**
 * El emisor guardado después de leer la config: la sesión del asistente no la relee, y sin esto el segundo comprobante
 * volvería a preguntar. Si no se puede releer, la que ya se tenía: pedir un dato no puede frenar una emisión.
 */
function readSavedIssuer(): ArcliConfig['emisor'] | undefined {
  try {
    return withConfigService((service) => service.getConfig().emisor);
  } catch {
    return undefined;
  }
}

/** La config con todo lo que ya se sabe del emisor. */
function withKnownIssuer(config: ArcliConfig): ArcliConfig {
  const saved = { ...config, emisor: { ...readSavedIssuer(), ...config.emisor } };
  const missing: readonly string[] = listMissingIssuerKeys(saved);

  return unsaved
    .filter(([key]) => missing.includes(key))
    .reduce((known, [key, value]) => applyIssuerValue(known, key, value), saved);
}

/** Los tres juntos. Si no se pueden guardar, se avisa y lo respondido vale igual. */
function saveIssuer(answers: IssuerAnswers): void {
  try {
    withConfigService((service) => {
      service.changeValues({ remove: [], set: answers });
    });
  } catch (error) {
    unsaved = [...unsaved, ...answers];
    writeTerminalOutput(
      noticePanel(
        `No se pudieron guardar los datos del emisor en la config (${errorText(error)}). Valen hasta que cierres ARCLI.`,
        'warning',
      ),
    );

    return;
  }

  const where = wasAssistantOpened() ? 'en Configuración' : 'con `arcli config establecer`';

  writeTerminalOutput(noticePanel(`Guardamos los datos del emisor en la config. Se cambian ${where}.`, 'success'));
}

/**
 * Pide los datos del emisor que faltan y los guarda en la config. Con Esc (`escape` dice qué pasa) no guarda ninguno y
 * devuelve la config como estaba, todavía incompleta.
 */
export async function completeIssuer(config: ArcliConfig, escape = 'seguir sin PDF'): Promise<ArcliConfig> {
  if (listMissingIssuerKeys(config).length === 0) {
    return config;
  }

  let completed = withKnownIssuer(config);
  const missing = listMissingIssuerKeys(completed) as IssuerKey[];
  const answers: Array<IssuerAnswers[number]> = [];

  if (missing.length === 0) {
    return completed;
  }

  writeTerminalOutput(noticePanel('Para el PDF faltan datos del emisor. Quedan guardados para los próximos.', 'muted'));

  for (const key of missing) {
    const value = await askTextStep(ISSUER_QUESTIONS[key], {
      escapeLabel: escape,
      validate: (text) => validateConfigValue(key, text),
    });

    if (value === BACK) {
      return config;
    }

    answers.push([key, value]);
    completed = applyIssuerValue(completed, key, value);
  }

  saveIssuer(answers);

  return completed;
}

/** Que el email pedido no sale, dicho antes de emitir: `reason`, por qué, y `after`, qué hace falta para mandarlo. */
const emailWillNotBeSent = (reason: string, after: string): string =>
  `El email no va a salir${reason}. Podés emitir igual y mandarlo después con \`arcli email enviar\`${after}.`;

/** Ofrece configurar el email que se pidió. Lo que falle se muestra: el comprobante es lo principal y se emite igual. */
async function offerEmailAccount(): Promise<ArcliConfig['email']> {
  try {
    return await readyEmailAccount();
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    showStepError(error);

    return undefined;
  }
}

/** Lo que "¿Emitimos?" necesita tener listo del emisor, en una emisión: sus datos para el PDF y su email. */
export interface EmissionIssuer {
  /** La config con lo completado, para el PDF, el email y lo que se guarda del comprobante. */
  readonly config: () => ArcliConfig;
  /**
   * "¿Emitimos?" con los datos pedidos antes, si el PDF ya está pedido (flag, archivo o `pdf siempre`), o después de
   * elegir "emitir y generar el PDF". Siempre antes de emitir: ahí Esc vuelve a "¿Emitimos?", porque emitir no tiene
   * vuelta atrás.
   */
  readonly confirm: <A>(ask: (plan: EmissionConfirmationPlan) => Promise<A>) => Promise<A | EmissionChoice>;
  /** Se pidieron y se dejaron sin completar: no se vuelven a pedir ni se hacen las otras preguntas del PDF. */
  readonly declined: () => boolean;
  /** Los avisos de la vista previa sin el de que falta configurar el email, si se configuró después. */
  readonly currentWarnings: (warnings: readonly string[]) => readonly string[];
}

/**
 * Lo que dura entre dos "¿Emitimos?" de la misma emisión del asistente (se vuelve atrás y se llega de nuevo): quien
 * dijo que no a los datos del emisor o a configurar el email ya contestó, y que el email no sale se dice una vez.
 */
export interface IssuerMemo {
  declined: boolean;
  emailSkipped?: boolean;
}

/** `vouchers`, de cada comprobante que se va a emitir, el PDF decidido y el email pedido. */
export function createEmissionIssuer(
  config: ArcliConfig,
  vouchers: ReadonlyArray<{ readonly email?: unknown; readonly pdf?: boolean }>,
  memo: IssuerMemo = { declined: false },
): EmissionIssuer {
  const flags = vouchers.map(({ pdf }) => pdf);
  const plan = planEmissionConfirmation({ flags, mode: config.pdf });
  const byConfig = plan.initial === 'emitir-con-pdf';
  let used = config;
  let asked = false;
  let declined = false;
  /** La cuenta configurada antes de emitir: la config leída al arrancar no la tiene. */
  let account: ArcliConfig['email'];
  /** Los avisos de la vista previa que dejan de ser ciertos con esa cuenta. */
  let outdated: readonly string[] = [];

  const skipEmail = (reason: string, after: string): void => {
    memo.emailSkipped = true;
    writeTerminalOutput(noticePanel(emailWillNotBeSent(reason, after), 'warning'));
  };

  const completeEmail = async (): Promise<void> => {
    if (memo.emailSkipped || !vouchers.some(({ email }) => email)) {
      return;
    }

    // El email lleva el PDF: sin los datos del emisor no sale, esté o no configurado.
    if (declined) {
      skipEmail(': lleva el PDF y faltan datos del emisor', '');

      return;
    }

    if (emailIsReady(config)) {
      return;
    }

    // Antes de la guía: después de ella, lo que faltaba ya no está en el disco.
    outdated = voucherEmailWarner(config)({ email: [] }, true);
    account = await offerEmailAccount();

    if (!account) {
      skipEmail('', ', con el email configurado');
    }
  };

  const complete = async (): Promise<void> => {
    if (asked) {
      return;
    }

    used = memo.declined ? config : await completeIssuer(config);
    asked = true;
    declined = listMissingIssuerKeys(used).length > 0;
    memo.declined = declined;
  };

  return {
    config: () => (account ? { ...used, email: account } : used),
    currentWarnings: (warnings) => (account ? warnings.filter((warning) => !outdated.includes(warning)) : warnings),
    declined: () => declined,
    confirm: async <A>(ask: (plan: EmissionConfirmationPlan) => Promise<A>) => {
      if (byConfig || flags.includes(true)) {
        await complete();
      }

      await completeEmail();

      // Sin los datos, "con PDF" no se ofrece: ese PDF ya no puede salir.
      const offered: EmissionConfirmationPlan =
        declined && plan.offerPdf ? { initial: 'emitir', offerPdf: false } : plan;

      for (;;) {
        const answer = await ask(offered);

        // Con `pdf siempre`, el PDF queda pendiente de generar, y el resultado dice cómo.
        if (declined && byConfig && answer === 'emitir') {
          return 'emitir-con-pdf';
        }

        if (answer !== 'emitir-con-pdf' || asked) {
          return answer;
        }

        const completed = await completeIssuer(config, 'volver');

        if (listMissingIssuerKeys(completed).length === 0) {
          used = completed;
          asked = true;

          return answer;
        }
      }
    },
  };
}
