import type { ErrorCode } from '../../lib/errors/error-codes';

/** Con qué se manda. La contraseña solo pasa de acá al adaptador: no va en un error, un aviso ni un JSON. */
export interface EmailAccount {
  readonly password: string;
  readonly port: number;
  readonly sender: string;
  readonly server: string;
  readonly user: string;
}

export interface EmailMessage {
  readonly attachment?: { readonly content: Uint8Array; readonly name: string };
  /** Copia oculta: le llega, y los demás no la ven. */
  readonly bcc?: string;
  readonly html?: string;
  readonly subject: string;
  readonly text: string;
  /** Todos en el mismo email. */
  readonly to: readonly string[];
}

interface EmailReceipt {
  /** Las direcciones que el servidor no aceptó; a las demás salió. */
  readonly rejected: readonly string[];
}

/**
 * Quien manda el email. Lo implementa `src/services/email`; si falla, tira un `EmailError`. Con la señal abortada antes
 * de entregarlo no sale y tira el motivo de la señal; después de entregarlo, `EMAIL_UNCERTAIN`.
 */
export interface EmailSender {
  send(account: EmailAccount, message: EmailMessage, signal?: AbortSignal): Promise<EmailReceipt>;
}

/** Lo que pasó con el email de un comprobante. */
export interface EmailOutcome {
  /** También si salió, cuando el servidor no aceptó alguna dirección. */
  readonly error?: {
    readonly code: ErrorCode;
    /** Con qué mandarlo después. Va aparte de `suggestion` para mostrarlo sin partirlo. */
    readonly command?: string;
    readonly message: string;
    readonly suggestion?: string;
  };
  /** `null`: el servidor lo recibió y no se sabe si lo mandó. */
  readonly sent: boolean | null;
  readonly to: readonly string[];
}
