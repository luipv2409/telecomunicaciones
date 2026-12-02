import bcrypt from 'bcryptjs';
import { db } from './src/db';

async function crearAdministrador() {
  const username = process.env.SEED_ADMIN_USERNAME || 'admin';
  const password = process.env.SEED_ADMIN_PASSWORD || '';
  if (!/^[a-z0-9._-]{3,50}$/.test(username) || password.length < 12 || Buffer.byteLength(password) > 72) {
    throw new Error('Configura SEED_ADMIN_USERNAME y una contraseña de 12 caracteres a 72 bytes en SEED_ADMIN_PASSWORD.');
  }

  const hash = await bcrypt.hash(password, 12);
  const resultado = await db.query(
    "INSERT INTO usuarios (username, password_hash, rol) VALUES ($1, $2, 'admin') ON CONFLICT (username) DO NOTHING",
    [username, hash]
  );
  if (resultado.rowCount !== 1) throw new Error('El usuario ya existe.');
  console.log('Administrador creado.');
}

crearAdministrador().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.end());
