import { createHash, timingSafeEqual } from 'node:crypto';
import { FastifyReply, FastifyRequest } from 'fastify';
import { db } from './db';

export type Sesion = { id: number; username: string; rol: string; exp: number };

export function identificadorValido(valor: unknown): valor is string {
  return typeof valor === 'string' && valor === valor.trim() &&
    /^[\p{L}\p{N}][\p{L}\p{N}_. -]{0,49}$/u.test(valor);
}

export async function cargarSesion(datos: unknown): Promise<Sesion | null> {
  const sesion = datos as Partial<Sesion> | null;
  if (!sesion || !Number.isSafeInteger(sesion.id) || typeof sesion.exp !== 'number' ||
      sesion.exp <= Date.now() / 1000) return null;

  const { rows } = await db.query('SELECT username, rol FROM usuarios WHERE id = $1', [sesion.id]);
  const usuario = rows[0];
  if (!usuario || usuario.username !== sesion.username || usuario.rol !== sesion.rol) return null;
  return sesion as Sesion;
}

export async function exigirSesion(request: FastifyRequest, reply: FastifyReply, soloAdmin = false) {
  try {
    await request.jwtVerify();
  } catch {
    reply.code(401).send({ error: 'Sesión no válida o vencida' });
    return null;
  }
  const sesion = request.user as Sesion;
  if (soloAdmin && sesion.rol !== 'admin') {
    reply.code(403).send({ error: 'Acceso denegado' });
    return null;
  }
  return sesion;
}

export async function exigirVehiculo(request: FastifyRequest, reply: FastifyReply, dispositivoId: string, soloAdmin = false) {
  const sesion = await exigirSesion(request, reply, soloAdmin);
  if (!sesion) return null;
  if (sesion.rol === 'admin') return sesion;

  const permiso = await db.query('SELECT 1 FROM vehiculos_usuarios WHERE usuario_id = $1 AND dispositivo_id = $2', [sesion.id, dispositivoId]);
  if (permiso.rowCount) return sesion;
  reply.code(403).send({ error: 'Acceso denegado a este vehículo' });
  return null;
}

function leerCredenciales() {
  const valor = JSON.parse(process.env.TRACE_DEVICE_KEYS || '{}') as Record<string, { sha256: string; puente?: string }>;
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new Error('TRACE_DEVICE_KEYS debe ser un objeto');
  return new Map(Object.entries(valor).map(([id, datos]) => {
    if (!identificadorValido(id) || !datos || !/^[a-f0-9]{64}$/i.test(datos.sha256) ||
        (datos.puente !== undefined && !identificadorValido(datos.puente))) {
      throw new Error('Entrada inválida en TRACE_DEVICE_KEYS');
    }
    return [id, { hash: Buffer.from(datos.sha256, 'hex'), puente: datos.puente }];
  }));
}

const credenciales = leerCredenciales();
const dispositivosAnteriores = new Set((process.env.TRACE_LEGACY_DEVICES || '').split(',').map(id => id.trim()).filter(identificadorValido));
const puentesAnteriores = new Set((process.env.TRACE_LEGACY_BRIDGES || '').split(',').map(id => id.trim()).filter(identificadorValido));

export function verificarEquipo(request: FastifyRequest, dispositivoId: string, puente?: string): boolean {
  const clave = request.headers['x-device-key'];
  const credencial = credenciales.get(dispositivoId);
  if (typeof clave !== 'string' || !/^[a-zA-Z0-9_-]{32,128}$/.test(clave) || !credencial ||
      (puente !== undefined && credencial.puente !== puente)) return false;
  return timingSafeEqual(credencial.hash, createHash('sha256').update(clave).digest());
}

export function equipoAnteriorPermitido(request: FastifyRequest, id: string, puente = false): boolean {
  return request.headers['x-device-key'] === undefined &&
    (puente ? puentesAnteriores.has(id) : dispositivosAnteriores.has(id));
}
