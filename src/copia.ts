/**
 * Copias de seguridad. La de cada día la hace sola el servicio.
 *
 *   node dist/copia.js listar             las copias que hay
 *   node dist/copia.js sacar > copia.db   una copia de este momento, para guardar en otro lado
 *   node dist/copia.js restaurar NOMBRE   vuelve a una de la lista (se aplica al reiniciar el servicio)
 *   node dist/copia.js restaurar - < copia.db
 */
import 'dotenv/config';
import { createReadStream, createWriteStream, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { backupDir, copyDatabase, listBackups, newPartial, prepareRestore } from './services/backup.js';

async function main([command, name]: string[]): Promise<void> {
  const dbPath = process.env.SQLITE_DB_PATH;
  if (!dbPath) throw new Error('Falta SQLITE_DB_PATH.');

  if (command === 'listar') {
    for (const { name, bytes } of listBackups(dbPath)) console.log(`${name}\t${(bytes / 1024 / 1024).toFixed(1)} MB`);
  } else if (command === 'sacar') {
    const file = newPartial(dbPath);
    try {
      await copyDatabase(dbPath, file, dbPath);
      await pipeline(createReadStream(file), process.stdout);
    } finally {
      rmSync(file, { force: true });
    }
  } else if (command === 'restaurar' && name) {
    const received = name === '-' ? newPartial(dbPath) : undefined;
    try {
      if (received) await pipeline(process.stdin, createWriteStream(received, { mode: 0o600 }));
      const source = received ?? path.join(backupDir(dbPath), path.basename(name));
      if (!existsSync(source)) throw new Error('Esa copia no existe. Para ver las que hay: listar');
      await prepareRestore(dbPath, source);
    } finally {
      if (received) for (const suffix of ['', '-wal', '-shm']) rmSync(received + suffix, { force: true });
    }
    console.log('La copia está lista. Reiniciá el servicio para empezar a usarla.');
  } else {
    throw new Error('Uso: node dist/copia.js listar | sacar | restaurar NOMBRE | restaurar -');
  }
}

main(process.argv.slice(2)).catch(err => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
