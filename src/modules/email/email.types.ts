/** Con qué se manda. La contraseña solo pasa de acá al adaptador: no va en un error, un aviso ni un JSON. */
export interface EmailAccount {
  readonly password: string;
  readonly port: number;
  readonly sender: string;
  readonly server: string;
  readonly user: string;
}

export interface EmailMessage {
  readonly subject: string;
  readonly text: string;
  readonly to: string;
}

/** Quien manda el email. Lo implementa `src/services/email`; si falla, tira un `EmailError`. */
export interface EmailSender {
  send(account: EmailAccount, message: EmailMessage, signal?: AbortSignal): Promise<void>;
}
