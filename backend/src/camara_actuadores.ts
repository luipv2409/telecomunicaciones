import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { exigirVehiculo, identificadorValido, verificarEquipo } from './acceso';
import { publicarEvento } from './websocket';

interface FrameCamara {
  buffer: Buffer;
  contentType: string;
  timestamp: string;
}

// Almacenamiento en memoria ultrarrápido (no satura disco ni BD)
const ultimosFrames = new Map<string, FrameCamara>();
const estadoActuadores = new Map<string, Record<string, boolean>>();
const LIMITE_FRAME = 2 * 1024 * 1024;
const VIGENCIA_FRAME_MS = 60_000;
const nombresActuadores = ['corte_motor', 'alarma_sonora', 'luces_emergencia', 'bloqueo_puertas'] as const;

export function registrarEstadoActuadores(dispositivoId: string, nuevosEstados: Record<string, unknown>) {
  const actual = estadoActuadores.get(dispositivoId) || {};
  for (const nombre of nombresActuadores) {
    const valor = nuevosEstados[nombre];
    if (typeof valor === 'boolean') actual[nombre] = valor;
  }
  estadoActuadores.set(dispositivoId, actual);
}

// Validación estricta de cabecera mágica binaria de imagen
function tipoImagen(buf: Buffer): string | null {
  if (buf.length < 32 || buf.length > LIMITE_FRAME) return null;
  if (buf.readUInt16BE(0) === 0xffd8 && buf.readUInt16BE(buf.length - 2) === 0xffd9) return 'image/jpeg';
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP' &&
      buf.readUInt32LE(4) + 8 === buf.length) return 'image/webp';
  return null;
}

// Imagen SVG elegante por defecto si no hay foto disponible aún
function generarPlaceholderSvg(): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#09090b"/>
      <stop offset="100%" stop-color="#18181b"/>
    </linearGradient>
    <radialGradient id="lensGrad" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#27272a"/>
      <stop offset="65%" stop-color="#18181b"/>
      <stop offset="100%" stop-color="#09090b"/>
    </radialGradient>
  </defs>
  <rect width="640" height="480" fill="url(#bgGrad)"/>
  <g stroke="#27272a" stroke-width="1" opacity="0.35">
    <line x1="80" y1="0" x2="80" y2="480"/>
    <line x1="160" y1="0" x2="160" y2="480"/>
    <line x1="240" y1="0" x2="240" y2="480"/>
    <line x1="320" y1="0" x2="320" y2="480"/>
    <line x1="400" y1="0" x2="400" y2="480"/>
    <line x1="480" y1="0" x2="480" y2="480"/>
    <line x1="560" y1="0" x2="560" y2="480"/>
    <line x1="0" y1="80" x2="640" y2="80"/>
    <line x1="0" y1="160" x2="640" y2="160"/>
    <line x1="0" y1="240" x2="640" y2="240"/>
    <line x1="0" y1="320" x2="640" y2="320"/>
    <line x1="0" y1="400" x2="640" y2="400"/>
  </g>
  <rect x="20" y="20" width="600" height="440" rx="14" fill="none" stroke="#3f3f46" stroke-width="1.5" stroke-dasharray="8 6"/>
  
  <!-- Lente y Camara -->
  <circle cx="320" cy="190" r="56" fill="url(#lensGrad)" stroke="#52525b" stroke-width="2.5"/>
  <circle cx="320" cy="190" r="34" fill="#09090b" stroke="#71717a" stroke-width="1.5"/>
  <circle cx="332" cy="178" r="9" fill="#a1a1aa" opacity="0.5"/>
  
  <!-- Badge Standby -->
  <rect x="220" y="265" width="200" height="28" rx="14" fill="#450a0a" stroke="#dc2626" stroke-width="1"/>
  <circle cx="236" cy="279" r="4" fill="#ef4444"/>
  <text x="325" y="284" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#fca5a5" text-anchor="middle" letter-spacing="1">MODO ESPERA (STANDBY)</text>
  
  <!-- Info -->
  <text x="320" y="325" font-family="system-ui, -apple-system, sans-serif" font-size="18" font-weight="700" fill="#f4f4f5" text-anchor="middle">Cámara a bordo</text>
  <text x="320" y="352" font-family="system-ui, -apple-system, sans-serif" font-size="13" fill="#a1a1aa" text-anchor="middle">Sin transmision activa desde el ESP32 o telefono celular</text>
  <text x="320" y="375" font-family="system-ui, -apple-system, sans-serif" font-size="12" fill="#71717a" text-anchor="middle">Presione el boton "Simular Frame" en el panel para probar el visor</text>
  
  <text x="320" y="430" font-family="monospace, monospace" font-size="11" fill="#52525b" text-anchor="middle">TRACE-MIN TELECOM - SISTEMA DE TELEMETRIA</text>
</svg>`;
  return Buffer.from(svg, 'utf-8');
}

function frameVigente(id: string) {
  const frame = ultimosFrames.get(id);
  if (!frame) return null;
  if (Date.now() - Date.parse(frame.timestamp) < VIGENCIA_FRAME_MS) return frame;
  ultimosFrames.delete(id);
  return null;
}

export const rutasCamaraActuadores: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: LIMITE_FRAME }, (_req, body, done) => done(null, body));

  fastify.post('/api/camara/frame', { bodyLimit: Math.ceil(LIMITE_FRAME * 4 / 3) + 1024 }, async (request, reply) => {
    const cuerpo = (request.body ?? {}) as { dispositivo_id?: unknown; id?: unknown; imagen_base64?: unknown };
    const binario = Buffer.isBuffer(request.body);
    const id = binario ? request.headers['x-dispositivo-id'] ?? request.headers['dispositivo-id'] : cuerpo.dispositivo_id ?? cuerpo.id;
    if (!identificadorValido(id)) return reply.code(400).send({ error: 'Identificador de cámara inválido' });
    if (!verificarEquipo(request, id) && !await exigirVehiculo(request, reply, id, true)) return;

    const base64 = typeof cuerpo.imagen_base64 === 'string' ? cuerpo.imagen_base64.replace(/^data:image\/(jpeg|png|webp);base64,/, '') : '';
    const buffer = binario ? request.body as Buffer : Buffer.from(base64, 'base64');
    const contentType = tipoImagen(buffer);
    if (!contentType) return reply.code(400).send({ error: 'Se requiere una imagen JPEG, PNG o WebP de hasta 2 MiB' });
    for (const deviceId of ultimosFrames.keys()) frameVigente(deviceId);
    if (!ultimosFrames.has(id) && ultimosFrames.size >= 32) {
      return reply.code(429).send({ error: 'Límite de cámaras activas alcanzado' });
    }
    const timestamp = new Date().toISOString();
    ultimosFrames.set(id, { buffer, contentType, timestamp });
    const datos = { dispositivo_id: id, timestamp, tamano_bytes: buffer.length };
    publicarEvento({ tipo_evento: 'camara_frame', ...datos }, id);
    return { estado: 'ok', ...datos };
  });

  fastify.get<{ Params: { dispositivo_id: string } }>('/api/camara/:dispositivo_id/frame', async (request, reply) => {
    const id = request.params.dispositivo_id;
    if (!await exigirVehiculo(request, reply, id)) return;
    const frame = frameVigente(id);
    reply.header('Cache-Control', 'private, no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!frame) return reply.type('image/svg+xml').send(generarPlaceholderSvg());
    return reply.header('X-Timestamp-Frame', frame.timestamp).type(frame.contentType).send(frame.buffer);
  });

  fastify.get<{ Params: { dispositivo_id: string } }>('/api/camara/:dispositivo_id/info', async (request, reply) => {
    const id = request.params.dispositivo_id;
    if (!await exigirVehiculo(request, reply, id)) return;
    const frame = frameVigente(id);
    const edad = frame ? Math.max(0, Math.floor((Date.now() - Date.parse(frame.timestamp)) / 1000)) : null;
    return { dispositivo_id: id, activo: edad !== null && edad < 30, ultimo_frame: frame?.timestamp ?? null,
      edad_segundos: edad, tamano_bytes: frame?.buffer.length ?? 0 };
  });

  fastify.delete<{ Params: { dispositivo_id: string } }>('/api/camara/:dispositivo_id/frame', async (request, reply) => {
    const id = request.params.dispositivo_id;
    if (!await exigirVehiculo(request, reply, id, true)) return;
    ultimosFrames.delete(id);
    return { estado: 'ok' };
  });

  fastify.get<{ Params: { dispositivo_id: string } }>('/api/actuadores/:dispositivo_id', async (request, reply) => {
    const id = request.params.dispositivo_id;
    if (!await exigirVehiculo(request, reply, id)) return;
    return { dispositivo_id: id, actuadores: estadoActuadores.get(id) ?? {}, comandos_pendientes: 0, control_remoto: false };
  });

  fastify.post<{ Params: { dispositivo_id: string } }>('/api/actuadores/:dispositivo_id', async (request, reply) => {
    if (!await exigirVehiculo(request, reply, request.params.dispositivo_id, true)) return;
    return reply.code(503).send({ error: 'El control remoto de actuadores está deshabilitado' });
  });
};
