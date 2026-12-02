import { FastifyPluginAsync } from 'fastify';
import { equipoAnteriorPermitido, exigirVehiculo, identificadorValido, verificarEquipo } from './acceso';
import { db } from './db';
import { publicarEvento } from './websocket';
import { registrarHeartbeatOta } from './ota';
import { registrarEstadoActuadores } from './camara_actuadores';

const campos = {
  temperatura: 'te', vibracion: 'vi', voltaje: 'vo', velocidad: 've', altitud: 'al',
  rumbo: 'ru', bateria: 'ba', pitch: 'pi', roll: 'ro', aceleracion_x: 'ax',
  aceleracion_y: 'ay', aceleracion_z: 'az'
} as const;
const nombreCampos = Object.keys(campos) as Array<keyof typeof campos>;

function objeto(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor as Record<string, unknown> : {};
}

export function numeroValido(valor: unknown): number | null {
  if (typeof valor !== 'number' && (typeof valor !== 'string' || valor.trim() === '')) return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

function normalizarLectura(entrada: unknown, ahora: number) {
  const cuerpo = objeto(entrada);
  const dispositivoId = cuerpo.dispositivo_id ?? cuerpo.d;
  const latitud = numeroValido(cuerpo.latitud ?? cuerpo.la);
  const longitud = numeroValido(cuerpo.longitud ?? cuerpo.lo);
  const hora = cuerpo.timestamp ?? cuerpo.t;
  const captura = typeof hora === 'string' ? Date.parse(hora) : typeof hora === 'number' ? hora : ahora;
  const eventoId = cuerpo.evento_id ?? null;

  if (!identificadorValido(dispositivoId) || latitud === null || Math.abs(latitud) > 90 ||
      longitud === null || Math.abs(longitud) > 180 || !Number.isFinite(captura) ||
      captura < Date.UTC(2000, 0, 1) || captura > ahora + 120_000 ||
      (eventoId !== null && (hora === undefined || typeof eventoId !== 'string' ||
        !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(eventoId)))) return null;

  const sensores = Object.fromEntries(nombreCampos.map(campo => [campo, numeroValido(cuerpo[campo] ?? cuerpo[campos[campo]])]));
  const extra = objeto(cuerpo.sensores_extra ?? cuerpo.se);
  const sensoresExtra = {
    distancia_cm: numeroValido(extra.distancia_cm),
    puerta_abierta: typeof extra.puerta_abierta === 'boolean' ? extra.puerta_abierta : null,
    gps_hardware: typeof extra.gps_hardware === 'boolean' ? extra.gps_hardware : null,
    puente_celular: typeof extra.puente_celular === 'boolean' ? extra.puente_celular : null
  };
  const timestamp = new Date(captura).toISOString();
  return { cuerpo, eventoId, captura, dispositivoId, latitud, longitud, timestamp, sensores, sensoresExtra };
}

type Lectura = NonNullable<ReturnType<typeof normalizarLectura>>;

async function guardarLectura(lectura: Lectura) {
  const { timestamp, dispositivoId, longitud, latitud, eventoId, sensores, sensoresExtra } = lectura;
  const resultado = await db.query(`
    INSERT INTO telemetria (timestamp, dispositivo_id, ubicacion, ${nombreCampos.join(', ')}, evento_id, recibido_en, sensores_extra)
    VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), ${nombreCampos.map((_, i) => `$${i + 5}`).join(', ')}, $17, NOW(), $18)
    ON CONFLICT (dispositivo_id, timestamp, evento_id) WHERE evento_id IS NOT NULL DO NOTHING
  `, [timestamp, dispositivoId, longitud, latitud, ...nombreCampos.map(campo => sensores[campo]), eventoId, sensoresExtra]);
  return resultado.rowCount === 1;
}

async function generarAlertas(lectura: Lectura) {
  const { timestamp, dispositivoId, longitud, latitud, sensores } = lectura;
  const { rows } = await db.query<{ tipo: string; mensaje: string }>(`
    WITH avisos AS (
      SELECT 'geocerca'::text AS tipo, 'Vehículo dentro de geocerca: ' || g.nombre AS mensaje
      FROM geocercas g
      WHERE ST_Covers(g.poligono, ST_SetSRID(ST_MakePoint($2, $3), 4326))
        AND (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = g.usuario_id AND u.rol = 'admin')
          OR EXISTS (SELECT 1 FROM vehiculos_usuarios vu WHERE vu.usuario_id = g.usuario_id AND vu.dispositivo_id = $1))
      UNION ALL
      SELECT 'exceso_velocidad', 'Exceso de velocidad: ' || $5::numeric || ' km/h'
      WHERE $5::numeric > COALESCE((SELECT limite_velocidad FROM vehiculos_meta WHERE dispositivo_id = $1), 80)
    )
    INSERT INTO alertas (dispositivo_id, tipo, mensaje, timestamp, ubicacion)
    SELECT $1, v.tipo, v.mensaje, $4, ST_SetSRID(ST_MakePoint($2, $3), 4326)
    FROM avisos v
    WHERE NOT EXISTS (
      SELECT 1 FROM alertas a WHERE a.dispositivo_id = $1 AND a.tipo = v.tipo
      AND (v.tipo = 'exceso_velocidad' OR a.mensaje = v.mensaje) AND a.timestamp > NOW() - INTERVAL '5 minutes'
    ) RETURNING tipo, mensaje
  `, [dispositivoId, longitud, latitud, timestamp, sensores.velocidad]);
  for (const aviso of rows) publicarEvento({ alerta: true, dispositivo_id: dispositivoId, timestamp, ...aviso }, dispositivoId);
}

export const rutasTelemetria: FastifyPluginAsync = async fastify => {
  await db.query(`
    ALTER TABLE telemetria ADD COLUMN IF NOT EXISTS evento_id UUID,
      ADD COLUMN IF NOT EXISTS recibido_en TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS sensores_extra JSONB;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_telemetria_evento
      ON telemetria (dispositivo_id, timestamp, evento_id) WHERE evento_id IS NOT NULL;
  `);

  fastify.post('/api/telemetria', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const cuerpo = objeto(request.body);
    const lote = cuerpo.lote !== undefined;
    const entradas = lote ? cuerpo.lote : [cuerpo];
    if (!Array.isArray(entradas) || !entradas.length || entradas.length > 24) {
      return reply.code(400).send({ error: 'El lote debe contener entre 1 y 24 lecturas' });
    }
    const ahora = Date.now();
    const lecturas = entradas.map(entrada => normalizarLectura(entrada, ahora));
    const primera = lecturas[0];
    if (!primera || !lecturas.every((lectura): lectura is Lectura => lectura !== null &&
      lectura.dispositivoId === primera.dispositivoId && (!lote || lectura.eventoId !== null))) {
      return reply.code(400).send({ error: 'Lectura inválida o lote con más de un dispositivo' });
    }

    const dispositivoId = primera.dispositivoId;
    const equipo = verificarEquipo(request, dispositivoId);
    const anterior = !lote && equipoAnteriorPermitido(request, dispositivoId);
    if (!equipo && !anterior) {
      if (lote || request.headers['x-device-key'] !== undefined || !request.headers.authorization) {
        return reply.code(401).send({ error: 'Se requiere una credencial de dispositivo' });
      }
      if (!await exigirVehiculo(request, reply, dispositivoId, true)) return;
    }

    try {
      let ultima: Lectura | undefined;
      for (const lectura of lecturas) {
        const nueva = await guardarLectura(lectura);
        if (nueva && lectura.captura >= ahora - 60_000 && (!ultima || ultima.captura <= lectura.captura)) ultima = lectura;
      }
      if (ultima) {
        publicarEvento({
          dispositivo_id: dispositivoId, lo: ultima.longitud, la: ultima.latitud,
          timestamp: ultima.timestamp, ...ultima.sensores, sensores_extra: ultima.sensoresExtra
        }, dispositivoId);
        try {
          await generarAlertas(ultima);
        } catch (error) {
          request.log.error({ err: error }, 'Error al evaluar alertas de telemetría');
        }
        if (equipo || anterior) registrarHeartbeatOta(dispositivoId, ultima.cuerpo);
        if (equipo) registrarEstadoActuadores(dispositivoId, objeto(ultima.cuerpo.actuadores));
      }
      return { estado: 'ok', comandos: [], ...(lote ? { recibidas: lecturas.length } : {}) };
    } catch (error) {
      request.log.error({ err: error }, 'Error al guardar telemetría');
      return reply.code(503).send({ error: 'La lectura puede reintentarse' });
    }
  });
};
