import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { equipoAnteriorPermitido, exigirSesion, identificadorValido, verificarEquipo } from './acceso';
import { numeroValido } from './telemetria';

const MAX_PUENTES = 20;
const EDAD_MAXIMA_MS = 5 * 60 * 1000;

interface LecturaPuente {
  datos: Record<string, unknown>;
  recibido: number;
}

const ultimasLecturas = new Map<string, LecturaPuente>();

function limpiarAntiguas() {
  const ahora = Date.now();
  for (const [id, lectura] of ultimasLecturas) {
    if (ahora - lectura.recibido > EDAD_MAXIMA_MS) {
      ultimasLecturas.delete(id);
    }
  }
}

export const rutasPuente: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.get('/api/info', async () => {
    const ips = (process.env.HOST_IPS || '')
      .split(',')
      .map((ip) => ip.trim())
      .filter((ip) => ip.length > 0);

    return {
      servidor: 'TRACE-MIN',
      ips,
      puerto_api: 3001,
      puerto_web: 8080,
      timestamp: new Date().toISOString()
    };
  });

  fastify.post('/api/puente/gps', { bodyLimit: 8192 }, async (request, reply) => {
    const cuerpo = (request.body as Record<string, unknown>) || {};
    const puenteId = String(cuerpo.puente_id || '').trim();
    const latitud = numeroValido(cuerpo.latitud);
    const longitud = numeroValido(cuerpo.longitud);
    const recibido = Date.now();
    const captura = cuerpo.timestamp === undefined ? recibido : Date.parse(String(cuerpo.timestamp));

    if (!identificadorValido(puenteId) || latitud === null || longitud === null ||
        Math.abs(latitud) > 90 || Math.abs(longitud) > 180 || !Number.isFinite(captura) ||
        captura < recibido - EDAD_MAXIMA_MS || captura > recibido + 120_000) {
      return reply.status(400).send({ error: 'puente_id, latitud y longitud son requeridos' });
    }

    if (!verificarEquipo(request, puenteId) && !equipoAnteriorPermitido(request, puenteId, true) &&
        !await exigirSesion(request, reply, true)) return;

    limpiarAntiguas();

    if (!ultimasLecturas.has(puenteId) && ultimasLecturas.size >= MAX_PUENTES) {
      return reply.status(429).send({ error: 'Límite de puentes alcanzado' });
    }

    const anterior = ultimasLecturas.get(puenteId);
    if (!anterior || Date.parse(String(anterior.datos.timestamp)) <= captura) {
      ultimasLecturas.set(puenteId, {
        datos: { ...cuerpo, latitud, longitud, timestamp: new Date(captura).toISOString() },
        recibido
      });
    }

    return { estado: 'ok' };
  });

  fastify.get('/api/puente/gps', async (request, reply) => {
    const { id } = request.query as { id?: string };
    const puenteId = String(id || '').trim();

    if (!identificadorValido(puenteId)) {
      return reply.status(400).send({ error: 'Falta el parámetro id' });
    }
    const idEquipo = request.headers['x-device-id'];
    const autenticado = identificadorValido(idEquipo) && verificarEquipo(request, idEquipo, puenteId);
    if (!autenticado && !equipoAnteriorPermitido(request, puenteId, true) &&
        !await exigirSesion(request, reply, true)) return;
    limpiarAntiguas();

    const lectura = ultimasLecturas.get(puenteId);
    if (!lectura) {
      return reply.status(404).send({ error: 'Sin datos del celular para este puente' });
    }

    return { ...lectura.datos, edad_ms: Math.max(0, Date.now() - Date.parse(String(lectura.datos.timestamp))) };
  });
};
