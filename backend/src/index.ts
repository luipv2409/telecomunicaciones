import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import websocketPlugin from '@fastify/websocket';
import fastifyJwt from '@fastify/jwt';
import { rutasHistorico } from './routes';
import { rutasPuente } from './puente';
import { rutasCamaraActuadores } from './camara_actuadores';
import { rutasOta } from './ota';
import { rutasAdminAnalitica } from './admin_analytics';
import { configurarWebSockets } from './websocket';
import { cargarSesion } from './acceso';
import { rutasTelemetria } from './telemetria';

const iniciarServidor = async () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error('JWT_SECRET debe contener al menos 32 bytes');
  }
  const origenes = (process.env.TRACE_CORS_ORIGINS || '').split(',').map(origen => origen.trim()).filter(Boolean);
  const fastify = Fastify({
    bodyLimit: 256 * 1024,
    trustProxy: (_direccion, salto) => salto === 0,
    logger: { level: 'warn' }
  });

  await fastify.register(fastifyCors, {
    origin: origenes,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
  });
  await fastify.register(websocketPlugin, { options: { maxPayload: 4096 } });
  await fastify.register(fastifyJwt, {
    secret,
    sign: { expiresIn: '8h' },
    trusted: async (_request, token) => (await cargarSesion(token)) !== null
  });
  await fastify.register(rutasHistorico);
  await fastify.register(rutasPuente);
  await fastify.register(rutasCamaraActuadores);
  await fastify.register(rutasOta);
  await fastify.register(rutasAdminAnalitica);
  await fastify.register(rutasTelemetria);

  configurarWebSockets(fastify);

  try {
    await fastify.listen({ port: 3000, host: '0.0.0.0' });
  } catch (error) {
    console.error('Error al iniciar el servidor:', error);
    process.exit(1);
  }
};

iniciarServidor().catch(error => {
  console.error('Error al configurar el servidor:', error);
  process.exitCode = 1;
});
