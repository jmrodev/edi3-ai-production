import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { VectorDatabase } from '../src/db.js';
import { applyPendingRestore, backupDir, dailyBackup, listBackups, prepareRestore } from '../src/services/backup.js';

let dir: string;
let dbPath: string;
let db: VectorDatabase;

const put = (id: string) => db.upsertDocument('grupo', id, id, `Texto de ${id}`, [`Texto de ${id}`]);
const ids = (file: string) => {
  const opened = new VectorDatabase(file);
  try {
    return opened.listDocuments('grupo', null).map(d => d.documentId);
  } finally {
    opened.close();
  }
};
const cli = (args: string[], input?: Buffer) => spawnSync(process.execPath, ['--import', 'tsx', 'src/copia.ts', ...args], {
  env: { ...process.env, SQLITE_DB_PATH: dbPath }, input, maxBuffer: 1e8
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'copia-'));
  dbPath = path.join(dir, 'rag.db');
  db = new VectorDatabase(dbPath);
  put('uno');
});
afterEach(() => {
  try { db.close(); } catch { /* ya cerrada */ }
  rmSync(dir, { recursive: true, force: true });
});

describe('copia de seguridad', () => {
  it('hace una por día, con la base en uso, en un solo archivo privado', async () => {
    const now = new Date('2026-12-28T10:00:00Z');
    assert.equal(await dailyBackup(dbPath, now), 'rag-2026-12-28.db');
    assert.equal(await dailyBackup(dbPath, now), undefined);
    assert.deepEqual(readdirSync(backupDir(dbPath)), ['rag-2026-12-28.db']);
    const file = path.join(backupDir(dbPath), 'rag-2026-12-28.db');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(ids(file), ['uno']);
  });

  it('conserva las últimas 7 y no toca otros archivos', async () => {
    writeFileSync(path.join(dir, 'x'), '');
    for (let day = 1; day <= 9; day++) await dailyBackup(dbPath, new Date(Date.UTC(2027, 0, day)));
    writeFileSync(path.join(backupDir(dbPath), 'antes-de-restaurar-2020.db'), '');
    await dailyBackup(dbPath, new Date(Date.UTC(2027, 0, 10)));
    const names = listBackups(dbPath).map(b => b.name);
    assert.equal(names.length, 8);
    assert.ok(names.includes('antes-de-restaurar-2020.db'));
    assert.ok(!names.includes('rag-2027-01-03.db') && names.includes('rag-2027-01-04.db'));
  });

  it('si la copia falla, no borra las anteriores ni deja restos', async () => {
    for (let day = 1; day <= 7; day++) await dailyBackup(dbPath, new Date(Date.UTC(2027, 0, day)));
    db.close();
    writeFileSync(dbPath, 'esto no es una base');
    await assert.rejects(dailyBackup(dbPath, new Date(Date.UTC(2027, 0, 8))));
    assert.equal(readdirSync(backupDir(dbPath)).length, 7);
  });
});

describe('restaurar', () => {
  it('vuelve a la copia recién al arrancar y guarda lo que había, con lo último escrito', async () => {
    await dailyBackup(dbPath, new Date('2026-12-28T10:00:00Z'));
    put('dos');
    await prepareRestore(dbPath, path.join(backupDir(dbPath), 'rag-2026-12-28.db'));
    put('tres'); // El servicio sigue andando hasta el reinicio.
    // Como si lo hubieran matado: la base y su -wal quedan sin cerrar.
    const previous = applyPendingRestore(dbPath)!;
    db.close();
    assert.deepEqual(ids(dbPath), ['uno']);
    assert.deepEqual(ids(path.join(backupDir(dbPath), previous)), ['dos', 'tres', 'uno']);
    assert.equal(applyPendingRestore(dbPath), undefined);
  });

  it('rechaza un archivo que no sirve y no cambia nada', () => {
    for (const input of [Buffer.alloc(0), Buffer.from('cualquier cosa'), readFileSync(dbPath).subarray(0, 5000)]) {
      const { status } = cli(['restaurar', '-'], input);
      assert.equal(status, 1);
      assert.ok(!existsSync(`${dbPath}.restaurar`));
    }
    assert.equal(cli(['restaurar', '../../etc/passwd']).status, 1);
    assert.deepEqual(readdirSync(backupDir(dbPath)), []);
  });

  it('saca una copia por la salida, la recibe de vuelta y el servicio arranca con ella', async () => {
    const { status, stdout } = cli(['sacar']);
    assert.equal(status, 0);
    assert.equal(stdout.subarray(0, 15).toString(), 'SQLite format 3');
    db.close();
    writeFileSync(dbPath, 'base rota'); // El servicio ya no puede arrancar.
    assert.equal(cli(['restaurar', '-'], stdout).status, 0);

    const service = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      env: { ...process.env, SQLITE_DB_PATH: dbPath, PORT: '18731', HOST: '127.0.0.1', EMBEDDINGS_PROVIDER: 'none', API_KEYS: '' }
    });
    try {
      let documents: any;
      for (let i = 0; i < 100 && !documents; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        documents = await fetch('http://127.0.0.1:18731/api/v1/knowledge/documents?tenantId=grupo').then(r => r.json(), () => undefined);
      }
      assert.deepEqual(documents.documents.map((d: any) => d.documentId), ['uno']);
      for (let i = 0; i < 50 && !listBackups(dbPath).some(b => b.name.startsWith('rag-')); i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(listBackups(dbPath).some(b => b.name.startsWith('rag-')), 'al arrancar hace la copia del día');
    } finally {
      service.kill();
    }
  });
});
