import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import '@fastify/jwt';
import { db } from './db';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { identificadorValido } from './acceso';

const hashInexistente = bcrypt.hashSync(randomBytes(32).toString('hex'), 10);
const intentosPorIp = new Map<string, number>();
const limpiadorIntentos = setInterval(() => intentosPorIp.clear(), 60_000);
limpiadorIntentos.unref();

export const rutasHistorico: FastifyPluginAsync = async (fastify: FastifyInstance) => {

  fastify.get('/api/health', async (request, reply) => {
    return { status: 'ok', server: 'TRACE-MIN Telemetria', timestamp: new Date().toISOString() };
  });

  fastify.get('/api/ready', async (_request, reply) => {
    try {
      await db.query('SELECT 1 FROM telemetria LIMIT 1');
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  fastify.post('/api/login', { bodyLimit: 4096 }, async (request, reply) => {
    const intentos = intentosPorIp.get(request.ip) || 0;
    if (intentos >= 30 || (!intentos && intentosPorIp.size >= 4096)) {
      return reply.header('Retry-After', '60').code(429).send({ error: 'Intenta de nuevo en un minuto' });
    }
    intentosPorIp.set(request.ip, intentos + 1);
    const { username, password } = (request.body ?? {}) as { username?: unknown; password?: unknown };
    if (typeof username !== 'string' || username.length > 50 || typeof password !== 'string' ||
        Buffer.byteLength(password) > 72) return reply.code(401).send({ error: 'Credenciales incorrectas' });

    const result = await db.query('SELECT * FROM usuarios WHERE username = $1', [username]);
    const usuario = result.rows[0];

    const match = await bcrypt.compare(password, usuario?.password_hash || hashInexistente);
    if (!usuario || !match) {
      return reply.status(401).send({ error: 'Credenciales incorrectas' });
    }

    const token = fastify.jwt.sign({ 
      id: usuario.id, 
      username: usuario.username, 
      rol: usuario.rol 
    });

    const { exp } = fastify.jwt.decode<{ exp: number }>(token)!;
    return { token, rol: usuario.rol, username: usuario.username, expira_en: exp * 1000 };
  });

  fastify.get('/api/flota/hoy', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'No autorizado' });
    }
    
    const user = request.user as any;
    
    let query = `
      SELECT 
        dispositivo_id,
        timestamp,
        ST_X(ubicacion::geometry) as lo,
        ST_Y(ubicacion::geometry) as la,
        temperatura,
        vibracion,
        voltaje,
        velocidad,
        altitud,
        rumbo,
        bateria,
        pitch,
        roll,
        aceleracion_x,
        aceleracion_y,
        aceleracion_z
      FROM telemetria
      WHERE timestamp >= (NOW() - INTERVAL '24 HOURS')
    `;
    const params: any[] = [];

    if (user.rol !== 'admin') {
      query += ` AND dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1)`;
      params.push(user.id);
    }
    
    query += ` ORDER BY timestamp ASC`;

    try {
      const result = await db.query(query, params);
      return result.rows;
    } catch (err) {
      console.error(err);
      return reply.status(500).send({ error: 'Error en base de datos' });
    }
  });

  fastify.get('/api/flota/dispositivos', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'No autorizado' });
    }

    const user = request.user as any;

    try {
      let query = '';
      const params: any[] = [];

      if (user.rol === 'admin') {
        query = 'SELECT DISTINCT dispositivo_id FROM telemetria ORDER BY dispositivo_id';
      } else {
        query = 'SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1 ORDER BY dispositivo_id';
        params.push(user.id);
      }

      const result = await db.query(query, params);
      return result.rows.map((row: any) => row.dispositivo_id);
    } catch(err) {
      console.error(err);
      return reply.status(500).send({ error: 'Error BD' });
    }
  });

  fastify.get('/api/flota/historial', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'No autorizado' });
    }

    const user = request.user as any;
    const { dispositivo_id, inicio, fin } = request.query as any;

    const desde = Date.parse(inicio);
    const hasta = Date.parse(fin);
    if (!identificadorValido(dispositivo_id) || !Number.isFinite(desde) || !Number.isFinite(hasta) ||
        desde > hasta || hasta - desde > 32 * 86_400_000) {
      return reply.status(400).send({ error: 'Indica un vehículo y un intervalo válido de hasta 32 días' });
    }

    if (user.rol !== 'admin') {
      const permiso = await db.query(
        'SELECT 1 FROM vehiculos_usuarios WHERE usuario_id = $1 AND dispositivo_id = $2',
        [user.id, dispositivo_id]
      );
      if (permiso.rows.length === 0) {
        return reply.status(403).send({ error: 'Acceso denegado a este vehículo' });
      }
    }

    const query = `
      SELECT 
        timestamp,
        ST_X(ubicacion::geometry) as lo,
        ST_Y(ubicacion::geometry) as la,
        velocidad, rumbo, bateria
      FROM telemetria
      WHERE dispositivo_id = $1 AND timestamp >= $2 AND timestamp <= $3
      ORDER BY timestamp ASC
    `;
    try {
      const result = await db.query(query, [dispositivo_id, inicio, fin]);
      return result.rows;
    } catch(err) {
      console.error(err);
      return reply.status(500).send({ error: 'Error BD' });
    }
  });

  fastify.get('/api/flota/kpis', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'No autorizado' });
    }

    const user = request.user as any;

    try {
      let query = `
        SELECT 
          dispositivo_id,
          MAX(velocidad) as vel_max,
          AVG(velocidad) as vel_promedio,
          COUNT(*) as puntos_registrados
        FROM telemetria
        WHERE timestamp >= (NOW() - INTERVAL '24 HOURS')
      `;
      const params: any[] = [];

      if (user.rol !== 'admin') {
        query += ` AND dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1)`;
        params.push(user.id);
      }

      query += ` GROUP BY dispositivo_id`;

      const result = await db.query(query, params);
      return result.rows;
    } catch(err) {
      console.error(err);
      return reply.status(500).send({ error: 'Error BD' });
    }
  });

  fastify.get('/api/geocercas', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'No autorizado' });
    }

    const user = request.user as any;

    try {
      let query = 'SELECT id, nombre, ST_AsGeoJSON(poligono)::json as poligono FROM geocercas';
      const params: any[] = [];

      if (user.rol !== 'admin') {
        query += ' WHERE usuario_id = $1 OR usuario_id IS NULL';
        params.push(user.id);
      }

      const result = await db.query(query, params);
      return result.rows;
    } catch(err) {
      console.error(err);
      return reply.status(500).send({ error: 'Error BD' });
    }
  });

  fastify.post('/api/geocercas', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'No autorizado' });
    }

    const user = request.user as any;
    const { nombre, poligono } = request.body as any;

    try {
      const query = `
        INSERT INTO geocercas (nombre, poligono, usuario_id)
        VALUES ($1, ST_GeomFromGeoJSON($2), $3) RETURNING id
      `;
      const result = await db.query(query, [nombre, JSON.stringify(poligono), user.id]);
      return { id: result.rows[0].id, estado: 'ok' };
    } catch(err) {
      console.error(err);
      return reply.status(500).send({ error: 'Error BD' });
    }
  });
};
