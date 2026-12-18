import { type AccessTicket, type ArcaServiceName, AuthRepository } from '@arcasdk/core';

type Login = (this: AuthRepository, serviceName: ArcaServiceName) => Promise<AccessTicket>;

/** Queda en el metodo envuelto y no en una variable del modulo: vale aunque el modulo se cargue dos veces. */
const INSTALLED = Symbol.for('arcli.sharedLogin');

/** Los logins en vuelo, por almacenamiento y servicio. Ni el ticket ni un error quedan aca: el ticket, en su storage. */
const inFlight = new WeakMap<object, Map<ArcaServiceName, Promise<AccessTicket>>>();

/**
 * De quien es el ticket: su almacenamiento, que ya fija CUIT y entorno (y en disco, la carpeta). `ticketStorage` es
 * privado en el SDK; si deja de estar, cada `AuthRepository` comparte solo sus propios logins.
 */
function ownerOf(auth: AuthRepository): object {
  return (auth as unknown as { readonly ticketStorage?: object }).ticketStorage ?? auth;
}

/**
 * Las consultas que van a la vez esperan un solo login a WSAA por servicio. Sin esto, cada una ve que no hay ticket y
 * lo pide, y WSAA rechaza la segunda (`coe.alreadyAuthenticated`) porque ya entrego uno vigente. El SDK pide el login
 * adentro de cada llamada (`BaseSoapRepository.createAuthenticatedProxy`) y no deja pasarle uno propio: se envuelve
 * `AuthRepository.login`, el unico lugar por donde piden ticket los servicios del SDK, el autenticador de WSFEX y el de
 * WSCDC.
 *
 * Se comparte por almacenamiento y servicio: wsfe y el padron son servicios distintos y cada uno hace el suyo. Vale
 * dentro del proceso; entre procesos, el siguiente relee el ticket del almacenamiento. Terminado (bien o mal), el
 * siguiente pedido vuelve a llamar al SDK, que relee el almacenamiento.
 */
export function installSharedLogin(): void {
  // La clase y no una instancia: `Arca` crea la suya.
  const prototype = AuthRepository.prototype as { login: Login };
  const { login } = prototype;

  // Sin `login` (un SDK que cambio, o un doble de los tests) no hay nada que compartir.
  if (typeof login !== 'function' || INSTALLED in login) {
    return;
  }

  function sharedLogin(this: AuthRepository, serviceName: ArcaServiceName): Promise<AccessTicket> {
    const owner = ownerOf(this);
    const logins = inFlight.get(owner) ?? new Map<ArcaServiceName, Promise<AccessTicket>>();
    const pending = logins.get(serviceName);

    if (pending) {
      return pending;
    }

    const started = login.call(this, serviceName).finally(() => {
      logins.delete(serviceName);
    });

    logins.set(serviceName, started);
    inFlight.set(owner, logins);

    return started;
  }

  prototype.login = Object.assign(sharedLogin, { [INSTALLED]: true });
}
