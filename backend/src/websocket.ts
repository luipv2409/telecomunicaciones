import { FastifyInstance } from 'fastify';
import { SocketStream } from '@fastify/websocket';
import { cargarSesion, Sesion } from './acceso';
import { db } from './db';

const VIGENCIA_PERMISOS_MS = 15_000;
type Socket = SocketStream['socket'];
type Suscripcion = { sesion: Sesion; vehiculos: Set<string>; validoHasta: number };
const suscripciones = new Map<Socket, Suscripcion>();

async function actualizarPermisos(sesion: Sesion): Promise<Suscripcion | null> {
  const usuario = await cargarSesion(sesion);
  if (!usuario) return null;
  const vehiculos = usuario.rol === 'admin' ? [] : (await db.query<{ dispositivo_id: string }>(
    'SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1', [usuario.id]
  )).rows;
  return {
    sesion: usuario,
    vehiculos: new Set(vehiculos.map(vehiculo => vehiculo.dispositivo_id)),
    validoHasta: Math.min(Date.now() + VIGENCIA_PERMISOS_MS, usuario.exp * 1000)
  };
}

export function publicarEvento(evento: object, dispositivoId?: string) {
  const ahora = Date.now();
  const mensaje = JSON.stringify(evento);
  for (const [socket, permiso] of suscripciones) {
    if (socket.readyState !== 1 || permiso.validoHasta <= ahora) continue;
    if (permiso.sesion.rol !== 'admin' && (!dispositivoId || !permiso.vehiculos.has(dispositivoId))) continue;
    if (socket.bufferedAmount > 256 * 1024) {
      socket.close(1013, 'El cliente no puede mantener el ritmo');
      continue;
    }
    socket.send(mensaje);
  }
}

export function configurarWebSockets(fastify: FastifyInstance) {
  fastify.get('/ws', { websocket: true }, (connection: SocketStream) => {
    const socket = connection.socket;
    const espera = setTimeout(() => socket.close(1008, 'Falta autenticación'), 5000);
    let renovar: NodeJS.Timeout | undefined;
    let cerrado = false;

    socket.once('close', () => {
      cerrado = true;
      clearTimeout(espera);
      clearInterval(renovar);
      suscripciones.delete(socket);
    });
    socket.on('error', () => socket.terminate());
    socket.once('message', async (mensaje: Buffer) => {
      try {
        const datos = JSON.parse(mensaje.toString()) as { tipo?: string; token?: string } | null;
        if (datos?.tipo !== 'autenticar' || typeof datos.token !== 'string') {
          socket.close(1008, 'Falta autenticación');
          return;
        }
        const datosSesion = fastify.jwt.verify<Sesion>(datos.token);
        const permiso = await actualizarPermisos(datosSesion);
        if (cerrado || socket.readyState !== 1) return;
        if (!permiso) {
          socket.close(1008, 'Sesión no válida');
          return;
        }
        clearTimeout(espera);
        suscripciones.set(socket, permiso);
        socket.send(JSON.stringify({ tipo_evento: 'sesion_lista' }));
        renovar = setInterval(async () => {
          try {
            const vigente = await actualizarPermisos(permiso.sesion);
            if (cerrado) return;
            if (vigente) suscripciones.set(socket, vigente);
            else socket.close(1008, 'Sesión no válida');
          } catch {
            socket.close(1011, 'Permisos no disponibles');
          }
        }, VIGENCIA_PERMISOS_MS - 1000);
      } catch {
        socket.close(1008, 'Sesión no válida');
      }
    });
  });
}
