import { createHash } from 'node:crypto';

const ALL_TENANTS = '*';
const READ_ONLY = 'leer=';
const digest = (key: string) => createHash('sha256').update(key).digest('hex');

export interface AppKey {
  /** Identifica a la clave sin revelarla. */
  app: string;
  /** Últimos 4 caracteres, o null si la clave es corta y mostrarían demasiado. */
  keyHint: string | null;
  projects: string[];
  readOnly: boolean;
}

/**
 * Claves de acceso por proyecto, desde API_KEYS:
 *   API_KEYS="clave1:proyecto-a|proyecto-b,clave2:*,clave3:leer=proyecto-a"
 * Con "leer=" la clave busca y pregunta, pero no carga, cambia ni borra.
 * Se guardan y comparan como hash, para no depender del tiempo de comparación.
 */
export class ApiKeys {
  private tenantsByKey = new Map<string, Set<string>>();
  private readOnlyKeys = new Set<string>();
  private apps = new Map<string, AppKey>();

  constructor(config = '') {
    for (const entry of config.split(',').map(e => e.trim()).filter(Boolean)) {
      const separator = entry.lastIndexOf(':');
      const key = entry.slice(0, separator).trim();
      const access = entry.slice(separator + 1).trim();
      const readOnly = access.startsWith(READ_ONLY);
      const tenants = access.slice(readOnly ? READ_ONLY.length : 0).split('|').map(t => t.trim()).filter(Boolean);
      // Un permiso mal escrito ("lee=...") no puede pasar por nombre de proyecto.
      const valid = !tenants.some(t => t.includes('='));
      if (separator < 1 || !key || tenants.length === 0 || !valid) {
        throw new Error('API_KEYS inválido. Formato: clave:proyecto1|proyecto2,otraClave:*,claveDeApp:leer=proyecto1');
      }
      this.tenantsByKey.set(digest(key), new Set(tenants));
      if (readOnly) this.readOnlyKeys.add(digest(key));
      const app = digest(key).slice(0, 12);
      this.apps.set(app, { app, keyHint: key.length >= 16 ? key.slice(-4) : null, projects: tenants, readOnly });
    }
  }

  get enabled(): boolean {
    return this.tenantsByKey.size > 0;
  }

  /** Proyectos habilitados para la clave, o undefined si la clave no existe. */
  tenantsFor(key: string | undefined): Set<string> | undefined {
    return key ? this.tenantsByKey.get(digest(key)) : undefined;
  }

  /** Con qué nombre se anota el uso de la clave, o undefined si no existe. */
  appFor(key: string | undefined): string | undefined {
    return this.tenantsFor(key) && digest(key!).slice(0, 12);
  }

  listApps(): AppKey[] {
    return [...this.apps.values()];
  }

  canWrite(key: string | undefined): boolean {
    return !key || !this.readOnlyKeys.has(digest(key));
  }

  /** Proyectos nombrados en API_KEYS, aunque todavía no tengan documentos. */
  get knownTenants(): string[] {
    return [...new Set([...this.tenantsByKey.values()].flatMap(tenants => [...tenants]))].filter(t => t !== ALL_TENANTS);
  }

  static allows(tenants: Set<string>, tenantId: string): boolean {
    return tenants.has(ALL_TENANTS) || tenants.has(tenantId);
  }
}
