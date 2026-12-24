import { AppError } from '../../lib/errors/app-error';
import { normalizeEmail } from '../../lib/identity/email';
import { shortenPath } from '../../lib/paths/mask-path';
import {
  formatEmailStatusAsText,
  formatGmailStepsAsText,
  formatTestEmailAsText,
} from '../../modules/email/email.presenter';
import type { EmailAccount } from '../../modules/email/email.types';
import { buildEmailStatus } from '../../modules/email/email-account';
import {
  ACCOUNT_PASSWORD_NOTICE,
  DEFAULT_EMAIL_PORT,
  emailProviderOf,
  GMAIL_APP_PASSWORDS_URL,
  GMAIL_SERVER,
  isGmailServer,
  isMicrosoftServer,
  MICROSOFT_ACCOUNT_REASON,
  MICROSOFT_SERVER_NOTICE,
  parseGmailAppPassword,
} from '../../modules/email/email-provider';
import { BACK, type Back, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { openUrl } from '../../services/browser/open-url';
import { nodeLocalFiles } from '../../services/files/local-files';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { savedEmailAccount, saveEmailAccount, sendTestEmail } from '../email-account';
import { formatCliError } from '../error-output';

import { actionChoice } from './action-choice';
import { waitForArca } from './arca-wait';
import { askSecretStep, askTextStep, chooseStep, confirm, isPromptCancellation } from './prompts';
import { runOptionMenu } from './saved-list-menu';
import { validateConfigKey } from './validate-config-key';

interface EmailAnswers {
  readonly provider?: 'gmail' | 'otro';
  readonly sender?: string;
  readonly server?: string;
  readonly port?: number;
  readonly user?: string;
  readonly password?: string;
}

/** Con Gmail (elegido, o por la dirección) el servidor, el puerto y el usuario ya se saben. */
const isGmail = ({ sender = '', server = '', provider }: EmailAnswers): boolean =>
  provider === 'gmail' || emailProviderOf(sender) === 'gmail' || isGmailServer(server);

function validateSender(value: string): string | true {
  if (!normalizeEmail(value)) {
    return 'Escribí un email, como nombre@dominio.com.';
  }

  return emailProviderOf(value) === 'microsoft' ? MICROSOFT_ACCOUNT_REASON : true;
}

const notEmpty = (value: string): string | true => (value.trim() ? true : 'Este dato es obligatorio.');

/** Pide la contraseña de aplicación hasta que tenga la forma de una: casi todos pegan primero la de su cuenta. */
async function askGmailPassword(): Promise<Back | string> {
  writeTerminalOutput(formatGmailStepsAsText());

  const ready = await chooseStep('¿Ya creaste la contraseña de aplicación?', [
    actionChoice('check', 'Sí, la tengo', true),
    actionChoice('cross', 'No, abrir la página de Google', false),
  ]);

  if (ready === BACK) {
    return BACK;
  }

  if (!ready) {
    openUrl(GMAIL_APP_PASSWORDS_URL);
  }

  for (;;) {
    const typed = await askSecretStep('Contraseña de aplicación:', { validate: notEmpty });

    if (typed === BACK) {
      return BACK;
    }

    const password = parseGmailAppPassword(typed);

    if (password) {
      return password;
    }

    writeTerminalOutput(noticePanel(ACCOUNT_PASSWORD_NOTICE, 'warning'));
    writeTerminalOutput(formatGmailStepsAsText());
  }
}

const askPassword = (gmail: boolean): Promise<Back | string> =>
  gmail ? askGmailPassword() : askSecretStep('Contraseña:', { validate: notEmpty });

const STEPS: ReadonlyArray<WizardStep<EmailAnswers>> = [
  {
    name: 'provider',
    run: async (_state, { previous }) => {
      const provider = await chooseStep<'gmail' | 'otro'>(
        '¿Desde qué email vas a mandar?',
        [
          { description: 'También el de una empresa, si lo abrís en Gmail', name: 'Gmail', value: 'gmail' },
          {
            description: 'El de tu dominio o de otro proveedor: vas a necesitar el nombre de su servidor',
            name: 'Otro',
            value: 'otro',
          },
        ],
        previous?.provider,
      );

      return provider === BACK ? BACK : { provider };
    },
  },
  {
    name: 'sender',
    run: async (_state, { previous }) => {
      const sender = await askTextStep('Tu email:', {
        inputHelp: 'como nombre@dominio.com',
        previousAnswer: previous?.sender,
        validate: validateSender,
      });

      return sender === BACK ? BACK : { sender: sender.trim() };
    },
  },
  {
    name: 'server',
    run: async (_state, { previous }) => {
      const server = await askTextStep('Servidor para mandar (SMTP):', {
        inputHelp: 'como smtp.miempresa.com',
        previousAnswer: previous?.server,
        validate: (value) => validateConfigKey('email.servidor', value),
      });

      if (server === BACK) {
        return BACK;
      }

      if (isMicrosoftServer(server)) {
        writeTerminalOutput(noticePanel(MICROSOFT_SERVER_NOTICE, 'warning'));
      }

      return { server: server.trim().toLowerCase() };
    },
    skip: isGmail,
  },
  {
    name: 'port',
    run: async (_state, { previous }) => {
      const port = await askTextStep('Puerto:', {
        defaultValue: String(previous?.port ?? DEFAULT_EMAIL_PORT),
        validate: (value) => validateConfigKey('email.puerto', value),
      });

      return port === BACK ? BACK : { port: Number(port) };
    },
    skip: isGmail,
  },
  {
    dependsOn: ['sender'],
    name: 'user',
    run: async ({ sender }, { previous }) => {
      const user = await askTextStep('Usuario:', {
        defaultValue: previous?.user ?? sender,
        hint: '(casi siempre es tu email)',
        validate: notEmpty,
      });

      return user === BACK ? BACK : { user };
    },
    skip: isGmail,
  },
  {
    name: 'password',
    run: async (state) => {
      const password = await askPassword(isGmail(state));

      return password === BACK ? BACK : { password };
    },
  },
];

function toAccount(answers: EmailAnswers): EmailAccount {
  const sender = requireStepValue(answers.sender, 'el email');
  const password = requireStepValue(answers.password, 'la contraseña');

  return isGmail(answers)
    ? { password, port: DEFAULT_EMAIL_PORT, sender, server: GMAIL_SERVER, user: sender }
    : {
        password,
        port: requireStepValue(answers.port, 'el puerto'),
        sender,
        server: requireStepValue(answers.server, 'el servidor'),
        user: requireStepValue(answers.user, 'el usuario'),
      };
}

function save(account: EmailAccount): void {
  const { leftovers, ownFile } = saveEmailAccount(account);
  const notices = [
    ...leftovers.map(
      (path) => `No se pudo borrar la contraseña anterior: quedó en ${shortenPath(path)}. Borrala a mano.`,
    ),
    ...(ownFile
      ? [
          `El archivo que usabas para la contraseña sigue en ${shortenPath(ownFile)}. ARCLI ya no lo usa: si no te sirve para otra cosa, borralo.`,
        ]
      : []),
  ];

  for (const notice of notices) {
    writeTerminalOutput(noticePanel(notice, 'warning'));
  }
}

async function sendTest(account: EmailAccount, to: string): Promise<void> {
  await waitForArca(`Mandando un email de prueba a ${to}...`, (signal) => sendTestEmail(account, to, signal));
  writeTerminalOutput(formatTestEmailAsText(account, to));
}

/** Manda la prueba a la misma casilla. Si no aceptan la contraseña, deja escribirla de nuevo las veces que haga falta. */
async function offerTest(): Promise<void> {
  const { sender } = savedEmailAccount();

  if (!(await confirm(`¿Mandamos un email de prueba a ${sender}?`, 'Sí, mandarlo', 'Ahora no'))) {
    return;
  }

  for (;;) {
    const account = savedEmailAccount();

    try {
      await sendTest(account, sender);

      return;
    } catch (error) {
      if (isPromptCancellation(error)) {
        throw error;
      }

      writeTerminalOutput(formatCliError(error));

      if (!(error instanceof AppError) || error.code !== 'EMAIL_AUTH_ERROR') {
        return;
      }
    }

    if (
      !(await confirm('¿Escribimos la contraseña de nuevo?', 'Sí, de nuevo', 'Ahora no', undefined, {
        icons: { yes: 'retry' },
      }))
    ) {
      return;
    }

    const password = await askPassword(isGmailServer(account.server));

    if (password === BACK) {
      return;
    }

    save({ ...account, password });
  }
}

/** `arcli email configurar`: nada se guarda hasta tener la contraseña, así cortar a mitad no deja una cuenta a medias. */
export async function runEmailSetup(): Promise<void> {
  writeTerminalOutput(
    noticePanel(
      'Vamos a configurar el email desde el que manda ARCLI. La contraseña queda en un archivo de esta computadora que solo podés leer vos.',
      'info',
    ),
  );

  const answers = await runWizard<EmailAnswers>(STEPS, {});

  if (!answers) {
    writeTerminalOutput(noticePanel('Configuración del email cancelada. No se guardó nada.', 'muted'));

    return;
  }

  save(toAccount(answers));

  const config = withConfigService((service) => service.getConfig());

  writeTerminalOutput(formatEmailStatusAsText(buildEmailStatus(config, nodeLocalFiles), { saved: true }));
  await offerTest();
}

/** "Mandar un email de prueba" del menú: como `email probar`, con la casilla propia ya escrita. */
async function runTestEmail(): Promise<void> {
  const account = savedEmailAccount();
  const to = await askTextStep('¿A qué dirección mandamos la prueba?', {
    defaultValue: account.sender,
    validate: (value) => (normalizeEmail(value) ? true : 'Escribí un email, como nombre@dominio.com.'),
  });

  if (to !== BACK) {
    await sendTest(account, normalizeEmail(to) ?? to);
  }
}

/** Configuración → Email: cómo está, configurarlo (la guía de `email configurar`) y mandar uno de prueba. */
export function runEmailMenu(): Promise<void> {
  const status = () =>
    buildEmailStatus(
      withConfigService((service) => service.getConfig()),
      nodeLocalFiles,
    );

  return runOptionMenu<'configurar' | 'probar'>(
    '¿Qué querés hacer?',
    () => [
      {
        description: 'La dirección desde la que manda ARCLI, paso a paso',
        name: 'Configurar el email',
        value: 'configurar',
      },
      ...(status().ready
        ? [
            {
              description: 'Para ver que la cuenta funciona',
              name: 'Mandar un email de prueba',
              value: 'probar' as const,
            },
          ]
        : []),
    ],
    async (action) => {
      await (action === 'configurar' ? runEmailSetup() : runTestEmail());
    },
    { before: () => writeTerminalOutput(formatEmailStatusAsText(status(), { inAssistant: true })) },
  );
}
