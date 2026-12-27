import { createHash } from 'node:crypto';

const ALL_TENANTS = '*';
const digest = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * Claves de acceso por proyecto, desde API_KEYS:
 *   API_KEYS="clave1:proyecto-a|proyecto-b,clave2:*"
 * Se guardan y comparan como hash, para no depender del tiempo de comparación.
 */
export class ApiKeys {
  private tenantsByKey = new Map<string, Set<string>>();

  constructor(config = '') {
    for (const entry of config.split(',').map(e => e.trim()).filter(Boolean)) {
      const separator = entry.lastIndexOf(':');
      const key = entry.slice(0, separator).trim();
      const tenants = entry.slice(separator + 1).split('|').map(t => t.trim()).filter(Boolean);
      if (separator < 1 || !key || tenants.length === 0) {
        throw new Error('API_KEYS inválido. Formato: clave:proyecto1|proyecto2,otraClave:*');
      }
      this.tenantsByKey.set(digest(key), new Set(tenants));
    }
  }

  get enabled(): boolean {
    return this.tenantsByKey.size > 0;
  }

  /** Proyectos habilitados para la clave, o undefined si la clave no existe. */
  tenantsFor(key: string | undefined): Set<string> | undefined {
    return key ? this.tenantsByKey.get(digest(key)) : undefined;
  }

  static allows(tenants: Set<string>, tenantId: string): boolean {
    return tenants.has(ALL_TENANTS) || tenants.has(tenantId);
  }
}
