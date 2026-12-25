import { describe, expect, it } from 'vitest';

import * as times from '../times';

/** A mano y no calculados: cambiar uno del que dependen otros muestra acá todo lo que se movió. */
it('cuánto vale cada tiempo', () => {
  expect({ ...times }).toEqual({
    ARCA_EMISSION_TIMEOUT_MS: 120_000,
    ARCA_LOGIN_TIMEOUT_MS: 60_000,
    ARCA_QUERY_TIMEOUT_MS: 30_000,
    ARCA_SLOW_MS: 3000,
    ARCA_STATUS_TIMEOUT_MS: 5000,
    CERTIFICATE_EXPIRY_WARNING_DAYS: 30,
    CHANGELOG_FETCH_TIMEOUT_MS: 3000,
    CONFIG_WAIT_MS: 5000,
    DEFAULT_BUSY_TIMEOUT_MS: 5000,
    EMAIL_CONNECT_TIMEOUT_MS: 15_000,
    EMAIL_SOCKET_TIMEOUT_MS: 120_000,
    EMPTY_AFTER_MS: 2_592_000_000,
    LOCK_WAIT_MS: 40_000,
    MAX_SENDING_DELAY_MS: 60_000,
    MINUTE: 60_000,
    MONOTRIBUTO_FETCH_TIMEOUT_MS: 5000,
    PENDING_BUSY_TIMEOUT_MS: 5000,
    QUICK_BUSY_TIMEOUT_MS: 250,
    RECENT_DAMAGE_MS: 10_000,
    RECENT_DAMAGE_WAIT_MS: 3000,
    RENAME_PAUSE_MS: 100,
    RESPONSIVE_BUSY_TIMEOUT_MS: 50,
    SENDING_EXPIRES_MS: 300_000,
    STALE_TEMPORARY_MS: 600_000,
    VERIFY_LIMIT_MS: 30_000,
    VERIFY_RECHECK_MS: 3000,
    VERSION_CHECK_INTERVAL_MS: 86_400_000,
    VERSION_FETCH_TIMEOUT_MS: 1500,
    WRITE_RETRY_BUDGET_MS: 30_000,
    WRITE_RETRY_PAUSE_MS: { max: 300, min: 50 },
  });
});

/** Las que no salen de una cuenta. La de la cola que evita facturar dos veces está en pending-times.test.ts. */
describe('lo que tiene que ser menor que otra cosa', () => {
  it.each([
    ['ARCA_SLOW_MS', 'ARCA_STATUS_TIMEOUT_MS', 'si no, nunca se vería "con demoras"'],
    ['WRITE_RETRY_BUDGET_MS', 'LOCK_WAIT_MS', 'si no, se esperaría el turno dos veces'],
    ['QUICK_BUSY_TIMEOUT_MS', 'DEFAULT_BUSY_TIMEOUT_MS', 'si no, la escritura rápida no sería más rápida'],
    ['RESPONSIVE_BUSY_TIMEOUT_MS', 'PENDING_BUSY_TIMEOUT_MS', 'si no, al emitir no habría un segundo intento'],
    ['VERIFY_RECHECK_MS', 'VERIFY_LIMIT_MS', 'si no, nunca se volvería a mirar el número'],
  ] as const)('%s es menor que %s', (smaller, larger, why) => {
    expect(times[smaller], why).toBeLessThan(times[larger]);
  });
});
