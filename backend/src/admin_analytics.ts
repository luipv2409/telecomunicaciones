import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { db } from './db';
import { listarDispositivosOta } from './ota';

async function asegurarEsquemaAdmin() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS vehiculos_meta (
        dispositivo_id VARCHAR(50) PRIMARY KEY,
        alias VARCHAR(100),
        placa VARCHAR(30),
        tipo VARCHAR(40) DEFAULT 'Camión Blindado',
        color VARCHAR(20) DEFAULT '#06b6d4',
        limite_velocidad NUMERIC DEFAULT 80,
        notas TEXT,
        actualizado_en TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // Garantizar que las secuencias SERIAL estén sincronizadas con los IDs iniciales de init.sql
    await db.query(`
      SELECT setval(
        pg_get_serial_sequence('usuarios', 'id'),
        COALESCE((SELECT MAX(id) FROM usuarios), 1),
        true
      );
    `);
  } catch (err) {
    console.error('[ADMIN] Error asegurando esquema vehiculos_meta:', err);
  }
}

function resolverVentana(rangoRaw?: string): {
  rango: '24h' | '7d' | '30d';
  intervaloSql: string;
  bucketSql: string;
  formatoEtiqueta: string;
} {
  const r = String(rangoRaw || '24h').toLowerCase();
  if (r === '7d') {
    return {
      rango: '7d',
      intervaloSql: '7 DAYS',
      bucketSql: '2 hours',
      formatoEtiqueta: 'DD/MM HH24:00'
    };
  }
  if (r === '30d') {
    return {
      rango: '30d',
      intervaloSql: '30 DAYS',
      bucketSql: '12 hours',
      formatoEtiqueta: 'DD/MM'
    };
  }
  return {
    rango: '24h',
    intervaloSql: '24 HOURS',
    bucketSql: '15 minutes',
    formatoEtiqueta: 'HH24:MI'
  };
}

export const rutasAdminAnalitica: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  await asegurarEsquemaAdmin();

  // Helper interno de autorización
  const verificarAuth = async (request: any, reply: any, soloAdmin = false) => {
    try {
      await request.jwtVerify();
    } catch {
      reply.status(401).send({ error: 'No autorizado' });
      return null;
    }
    const user = request.user as any;
    if (soloAdmin && user.rol !== 'admin') {
      reply.status(403).send({ error: 'Se requieren permisos de administrador' });
      return null;
    }
    return user;
  };

  // =========================================================================
  // 1. METADATOS DE VEHÍCULOS (para Mapa, Dashboard e Historial)
  // =========================================================================
  fastify.get('/api/flota/meta', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    try {
      let query = 'SELECT dispositivo_id, alias, placa, tipo, color, limite_velocidad, notas FROM vehiculos_meta';
      const params: any[] = [];
      if (user.rol !== 'admin') {
        query += ' WHERE dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1)';
        params.push(user.id);
      }
      const res = await db.query(query, params);
      const mapa: Record<string, any> = {};
      for (const row of res.rows) {
        mapa[row.dispositivo_id] = {
          dispositivo_id: row.dispositivo_id,
          alias: row.alias || '',
          placa: row.placa || '',
          tipo: row.tipo || 'Camión Blindado',
          color: row.color || '#06b6d4',
          limite_velocidad: Number(row.limite_velocidad || 80),
          notas: row.notas || ''
        };
      }
      return mapa;
    } catch (err) {
      console.error('[FLOTA META] Error:', err);
      return reply.status(500).send({ error: 'Error consultando metadatos de flota' });
    }
  });

  // =========================================================================
  // 2. ANALÍTICA REAL (KPIs, Distancia km, Tiempos, Series TimescaleDB)
  // =========================================================================
  fastify.get('/api/analytics/resumen', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    const q = (request.query as Record<string, string>) || {};
    const dispositivoFiltro = q.dispositivo_id && q.dispositivo_id !== 'todos' ? q.dispositivo_id.trim() : null;
    const { rango, intervaloSql, bucketSql, formatoEtiqueta } = resolverVentana(q.rango);

    try {
      // Construir cláusula WHERE segura
      const whereParts: string[] = [`t.timestamp >= (NOW() - INTERVAL '${intervaloSql}')`];
      const params: any[] = [];

      if (user.rol !== 'admin') {
        params.push(user.id);
        whereParts.push(`t.dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $${params.length})`);
      }
      if (dispositivoFiltro) {
        params.push(dispositivoFiltro);
        whereParts.push(`t.dispositivo_id = $${params.length}`);
      }
      const whereSql = whereParts.join(' AND ');

      // A) KPIs globales + distancia real (filtrando saltos > 250m y deriva < 2m) + tiempos movimiento/detenido
      const kpiQuery = `
        WITH pasos AS (
          SELECT
            t.dispositivo_id,
            t.timestamp,
            t.velocidad,
            t.temperatura,
            t.voltaje,
            t.bateria,
            t.vibracion,
            t.ubicacion,
            LAG(t.ubicacion) OVER (PARTITION BY t.dispositivo_id ORDER BY t.timestamp) AS prev_ubic,
            LAG(t.timestamp) OVER (PARTITION BY t.dispositivo_id ORDER BY t.timestamp) AS prev_ts
          FROM telemetria t
          WHERE ${whereSql}
        ),
        metricas AS (
          SELECT
            dispositivo_id,
            timestamp,
            velocidad,
            temperatura,
            voltaje,
            bateria,
            vibracion,
            CASE
              WHEN prev_ubic IS NOT NULL THEN ST_Distance(ubicacion::geography, prev_ubic::geography)
              ELSE 0
            END AS dist_m,
            CASE
              WHEN prev_ts IS NOT NULL THEN GREATEST(0, LEAST(120, EXTRACT(EPOCH FROM (timestamp - prev_ts))))
              ELSE 0
            END AS dt_s
          FROM pasos
        )
        SELECT
          COUNT(*)::int AS total_puntos,
          COALESCE(SUM(CASE WHEN dist_m >= 2 AND dist_m <= 250 THEN dist_m ELSE 0 END) / 1000.0, 0) AS distancia_km,
          COALESCE(SUM(CASE WHEN COALESCE(velocidad, 0) >= 2.0 THEN dt_s ELSE 0 END) / 60.0, 0) AS tiempo_movimiento_min,
          COALESCE(SUM(CASE WHEN COALESCE(velocidad, 0) < 2.0 THEN dt_s ELSE 0 END) / 60.0, 0) AS tiempo_detenido_min,
          COALESCE(MAX(velocidad), 0) AS vel_max,
          COALESCE(AVG(velocidad), 0) AS vel_prom,
          COALESCE(AVG(velocidad) FILTER (WHERE velocidad >= 2.0), 0) AS vel_prom_movimiento,
          COALESCE(AVG(temperatura), 0) AS temp_prom,
          COALESCE(MAX(temperatura), 0) AS temp_max,
          COALESCE(AVG(voltaje), 0) AS voltaje_prom,
          COALESCE(AVG(bateria), 0) AS bateria_prom,
          COALESCE(MAX(vibracion), 0) AS vibracion_max
        FROM metricas;
      `;

      // B) Resumen desglosado por vehículo
      const porVehiculoQuery = `
        WITH pasos AS (
          SELECT
            t.dispositivo_id,
            t.timestamp,
            t.velocidad,
            t.temperatura,
            t.bateria,
            t.ubicacion,
            LAG(t.ubicacion) OVER (PARTITION BY t.dispositivo_id ORDER BY t.timestamp) AS prev_ubic,
            LAG(t.timestamp) OVER (PARTITION BY t.dispositivo_id ORDER BY t.timestamp) AS prev_ts
          FROM telemetria t
          WHERE ${whereSql}
        ),
        metricas AS (
          SELECT
            dispositivo_id,
            timestamp,
            velocidad,
            temperatura,
            bateria,
            CASE WHEN prev_ubic IS NOT NULL THEN ST_Distance(ubicacion::geography, prev_ubic::geography) ELSE 0 END AS dist_m,
            CASE WHEN prev_ts IS NOT NULL THEN GREATEST(0, LEAST(120, EXTRACT(EPOCH FROM (timestamp - prev_ts)))) ELSE 0 END AS dt_s
          FROM pasos
        )
        SELECT
          m.dispositivo_id,
          COALESCE(vm.alias, '') AS alias,
          COALESCE(vm.placa, '') AS placa,
          COALESCE(vm.color, '#06b6d4') AS color,
          COALESCE(vm.limite_velocidad, 80) AS limite_velocidad,
          COUNT(*)::int AS puntos,
          ROUND((COALESCE(SUM(CASE WHEN dist_m >= 2 AND dist_m <= 250 THEN dist_m ELSE 0 END) / 1000.0, 0))::numeric, 2) AS distancia_km,
          ROUND((COALESCE(SUM(CASE WHEN COALESCE(velocidad, 0) >= 2.0 THEN dt_s ELSE 0 END) / 60.0, 0))::numeric, 1) AS tiempo_movimiento_min,
          ROUND(COALESCE(MAX(velocidad), 0)::numeric, 1) AS vel_max,
          ROUND(COALESCE(AVG(velocidad), 0)::numeric, 1) AS vel_prom,
          ROUND(COALESCE(MAX(temperatura), 0)::numeric, 1) AS temp_max,
          ROUND(COALESCE(AVG(bateria), 100)::numeric, 0) AS bateria_prom,
          MAX(m.timestamp) AS ultima_vez
        FROM metricas m
        LEFT JOIN vehiculos_meta vm ON vm.dispositivo_id = m.dispositivo_id
        GROUP BY m.dispositivo_id, vm.alias, vm.placa, vm.color, vm.limite_velocidad
        ORDER BY ultima_vez DESC;
      `;

      // C) Series temporales agregadas con TimescaleDB time_bucket
      const seriesQuery = `
        SELECT
          time_bucket('${bucketSql}', t.timestamp) AS bucket,
          TO_CHAR(time_bucket('${bucketSql}', t.timestamp) AT TIME ZONE 'America/La_Paz', '${formatoEtiqueta}') AS etiqueta,
          ROUND(COALESCE(MAX(t.velocidad), 0)::numeric, 1) AS vel_max,
          ROUND(COALESCE(AVG(t.velocidad), 0)::numeric, 1) AS vel_prom,
          ROUND(COALESCE(AVG(t.temperatura), 0)::numeric, 1) AS temperatura,
          ROUND(COALESCE(AVG(t.voltaje), 0)::numeric, 2) AS voltaje,
          ROUND(COALESCE(AVG(t.bateria), 0)::numeric, 0) AS bateria,
          ROUND(COALESCE(AVG(t.vibracion), 0)::numeric, 2) AS vibracion,
          COUNT(*)::int AS puntos
        FROM telemetria t
        WHERE ${whereSql}
        GROUP BY bucket
        ORDER BY bucket ASC
        LIMIT 160;
      `;

      // D) Actividad por franja horaria / día
      const franjaExpr = rango === '24h'
        ? `TO_CHAR(t.timestamp AT TIME ZONE 'America/La_Paz', 'HH24') || 'h'`
        : `TO_CHAR(t.timestamp AT TIME ZONE 'America/La_Paz', 'DD/MM')`;
      const ordenExpr = rango === '24h'
        ? `DATE_TRUNC('hour', t.timestamp AT TIME ZONE 'America/La_Paz')`
        : `DATE_TRUNC('day', t.timestamp AT TIME ZONE 'America/La_Paz')`;

      const actividadQuery = `
        SELECT
          ${franjaExpr} AS franja,
          ${ordenExpr} AS orden_ts,
          COUNT(*)::int AS puntos,
          ROUND(COALESCE(MAX(t.velocidad), 0)::numeric, 1) AS vel_max,
          ROUND(COALESCE(AVG(t.velocidad), 0)::numeric, 1) AS vel_prom
        FROM telemetria t
        WHERE ${whereSql}
        GROUP BY franja, orden_ts
        ORDER BY orden_ts ASC
        LIMIT 31;
      `;

      // E) Conteo de alertas en el periodo y no leídas globales
      const alertaWhere: string[] = [`a.timestamp >= (NOW() - INTERVAL '${intervaloSql}')`];
      const alertaParams: any[] = [];
      if (user.rol !== 'admin') {
        alertaParams.push(user.id);
        alertaWhere.push(`a.dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $${alertaParams.length})`);
      }
      if (dispositivoFiltro) {
        alertaParams.push(dispositivoFiltro);
        alertaWhere.push(`a.dispositivo_id = $${alertaParams.length}`);
      }

      const alertasPeriodoQuery = `
        SELECT
          COUNT(*)::int AS total_alertas,
          COUNT(*) FILTER (WHERE a.tipo = 'exceso_velocidad')::int AS alertas_velocidad,
          COUNT(*) FILTER (WHERE a.tipo = 'geocerca')::int AS alertas_geocerca
        FROM alertas a
        WHERE ${alertaWhere.join(' AND ')};
      `;

      const noLeidasParams: any[] = [];
      let noLeidasQuery = `SELECT COUNT(*)::int AS no_leidas FROM alertas WHERE leida = FALSE`;
      if (user.rol !== 'admin') {
        noLeidasParams.push(user.id);
        noLeidasQuery += ` AND dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1)`;
      }

      const [kpiRes, vehRes, seriesRes, actRes, alertRes, noLeidasRes] = await Promise.all([
        db.query(kpiQuery, params),
        db.query(porVehiculoQuery, params),
        db.query(seriesQuery, params),
        db.query(actividadQuery, params),
        db.query(alertasPeriodoQuery, alertaParams),
        db.query(noLeidasQuery, noLeidasParams)
      ]);

      const k = kpiRes.rows[0] || {};
      const al = alertRes.rows[0] || {};
      const nl = noLeidasRes.rows[0] || {};

      // Límite de velocidad de referencia
      let limiteVelocidad = 80;
      if (dispositivoFiltro) {
        const metaLimit = await db.query('SELECT limite_velocidad FROM vehiculos_meta WHERE dispositivo_id = $1', [dispositivoFiltro]);
        if (metaLimit.rows[0]?.limite_velocidad) {
          limiteVelocidad = Number(metaLimit.rows[0].limite_velocidad);
        }
      }

      return {
        rango,
        dispositivo: dispositivoFiltro || 'todos',
        limite_velocidad: limiteVelocidad,
        kpis: {
          total_puntos: Number(k.total_puntos || 0),
          distancia_km: Number(Number(k.distancia_km || 0).toFixed(2)),
          tiempo_movimiento_min: Number(Number(k.tiempo_movimiento_min || 0).toFixed(1)),
          tiempo_detenido_min: Number(Number(k.tiempo_detenido_min || 0).toFixed(1)),
          vel_max: Number(Number(k.vel_max || 0).toFixed(1)),
          vel_prom: Number(Number(k.vel_prom || 0).toFixed(1)),
          vel_prom_movimiento: Number(Number(k.vel_prom_movimiento || 0).toFixed(1)),
          temp_prom: Number(Number(k.temp_prom || 0).toFixed(1)),
          temp_max: Number(Number(k.temp_max || 0).toFixed(1)),
          voltaje_prom: Number(Number(k.voltaje_prom || 0).toFixed(2)),
          bateria_prom: Number(Number(k.bateria_prom || 0).toFixed(0)),
          vibracion_max: Number(Number(k.vibracion_max || 0).toFixed(2)),
          total_alertas: Number(al.total_alertas || 0),
          alertas_velocidad: Number(al.alertas_velocidad || 0),
          alertas_geocerca: Number(al.alertas_geocerca || 0),
          alertas_no_leidas: Number(nl.no_leidas || 0)
        },
        series: seriesRes.rows.map((r: any) => ({
          etiqueta: r.etiqueta,
          ts: r.bucket,
          vel_max: Number(r.vel_max || 0),
          vel_prom: Number(r.vel_prom || 0),
          temperatura: Number(r.temperatura || 0),
          voltaje: Number(r.voltaje || 0),
          bateria: Number(r.bateria || 0),
          vibracion: Number(r.vibracion || 0),
          puntos: Number(r.puntos || 0)
        })),
        actividad: actRes.rows.map((r: any) => ({
          franja: r.franja,
          puntos: Number(r.puntos || 0),
          vel_max: Number(r.vel_max || 0),
          vel_prom: Number(r.vel_prom || 0)
        })),
        vehiculos: vehRes.rows.map((r: any) => ({
          dispositivo_id: r.dispositivo_id,
          alias: r.alias,
          placa: r.placa,
          color: r.color,
          limite_velocidad: Number(r.limite_velocidad || 80),
          puntos: Number(r.puntos || 0),
          distancia_km: Number(r.distancia_km || 0),
          tiempo_movimiento_min: Number(r.tiempo_movimiento_min || 0),
          vel_max: Number(r.vel_max || 0),
          vel_prom: Number(r.vel_prom || 0),
          temp_max: Number(r.temp_max || 0),
          bateria_prom: Number(r.bateria_prom || 0),
          ultima_vez: r.ultima_vez
        }))
      };
    } catch (err) {
      console.error('[ANALYTICS] Error calculando resumen:', err);
      return reply.status(500).send({ error: 'Error calculando analítica' });
    }
  });

  // Exportación CSV de telemetría
  fastify.get('/api/analytics/export', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    const q = (request.query as Record<string, string>) || {};
    const dispositivoFiltro = q.dispositivo_id && q.dispositivo_id !== 'todos' ? q.dispositivo_id.trim() : null;
    const { rango, intervaloSql } = resolverVentana(q.rango);

    try {
      const whereParts: string[] = [`timestamp >= (NOW() - INTERVAL '${intervaloSql}')`];
      const params: any[] = [];
      if (user.rol !== 'admin') {
        params.push(user.id);
        whereParts.push(`dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $${params.length})`);
      }
      if (dispositivoFiltro) {
        params.push(dispositivoFiltro);
        whereParts.push(`dispositivo_id = $${params.length}`);
      }

      const res = await db.query(
        `
        SELECT
          timestamp,
          dispositivo_id,
          ST_Y(ubicacion::geometry) AS latitud,
          ST_X(ubicacion::geometry) AS longitud,
          velocidad,
          altitud,
          rumbo,
          temperatura,
          vibracion,
          bateria,
          voltaje,
          pitch,
          roll
        FROM telemetria
        WHERE ${whereParts.join(' AND ')}
        ORDER BY timestamp DESC
        LIMIT 10000
      `,
        params
      );

      const header = 'timestamp,dispositivo_id,latitud,longitud,velocidad_kmh,altitud_m,rumbo_deg,temperatura_c,vibracion_g,bateria_pct,voltaje_v,pitch_deg,roll_deg\n';
      const lines = res.rows.map((r: any) =>
        [
          new Date(r.timestamp).toISOString(),
          `"${String(r.dispositivo_id || '').replace(/"/g, '""')}"`,
          r.latitud ?? '',
          r.longitud ?? '',
          r.velocidad ?? '',
          r.altitud ?? '',
          r.rumbo ?? '',
          r.temperatura ?? '',
          r.vibracion ?? '',
          r.bateria ?? '',
          r.voltaje ?? '',
          r.pitch ?? '',
          r.roll ?? ''
        ].join(',')
      );

      const filename = `tracemin_${dispositivoFiltro || 'flota'}_${rango}.csv`;
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${filename}"`);
      return reply.send('\uFEFF' + header + lines.join('\n'));
    } catch (err) {
      console.error('[ANALYTICS EXPORT] Error:', err);
      return reply.status(500).send({ error: 'Error exportando CSV' });
    }
  });

  // =========================================================================
  // 3. CENTRO DE ALERTAS (Bitácora persistente)
  // =========================================================================
  fastify.get('/api/alertas', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    const q = (request.query as Record<string, string>) || {};
    const limite = Math.min(200, Math.max(10, Number(q.limite || 80)));

    try {
      const whereParts: string[] = [];
      const params: any[] = [];

      if (user.rol !== 'admin') {
        params.push(user.id);
        whereParts.push(`dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $${params.length})`);
      }
      if (q.dispositivo_id && q.dispositivo_id !== 'todos') {
        params.push(q.dispositivo_id.trim());
        whereParts.push(`dispositivo_id = $${params.length}`);
      }
      if (q.tipo && q.tipo !== 'todas') {
        params.push(q.tipo.trim());
        whereParts.push(`tipo = $${params.length}`);
      }
      if (q.solo_no_leidas === '1') {
        whereParts.push(`leida = FALSE`);
      }

      const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
      params.push(limite);

      const [listRes, countRes] = await Promise.all([
        db.query(
          `
          SELECT
            id,
            dispositivo_id,
            tipo,
            mensaje,
            timestamp,
            leida,
            ST_X(ubicacion::geometry) AS lo,
            ST_Y(ubicacion::geometry) AS la
          FROM alertas
          ${whereSql}
          ORDER BY timestamp DESC
          LIMIT $${params.length}
        `,
          params
        ),
        db.query(
          user.rol === 'admin'
            ? `SELECT COUNT(*)::int AS no_leidas FROM alertas WHERE leida = FALSE`
            : `SELECT COUNT(*)::int AS no_leidas FROM alertas WHERE leida = FALSE AND dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1)`,
          user.rol === 'admin' ? [] : [user.id]
        )
      ]);

      return {
        alertas: listRes.rows,
        no_leidas: Number(countRes.rows[0]?.no_leidas || 0)
      };
    } catch (err) {
      console.error('[ALERTAS] Error listando:', err);
      return reply.status(500).send({ error: 'Error consultando alertas' });
    }
  });

  fastify.patch('/api/alertas/:id/leer', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    try {
      if (user.rol === 'admin') {
        await db.query('UPDATE alertas SET leida = TRUE WHERE id = $1', [Number(id)]);
      } else {
        await db.query(
          `UPDATE alertas SET leida = TRUE WHERE id = $1 AND dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $2)`,
          [Number(id), user.id]
        );
      }
      return { ok: true };
    } catch (err) {
      console.error('[ALERTAS] Error marcando leida:', err);
      return reply.status(500).send({ error: 'Error actualizando alerta' });
    }
  });

  fastify.post('/api/alertas/leer-todas', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    try {
      if (user.rol === 'admin') {
        await db.query('UPDATE alertas SET leida = TRUE WHERE leida = FALSE');
      } else {
        await db.query(
          `UPDATE alertas SET leida = TRUE WHERE leida = FALSE AND dispositivo_id IN (SELECT dispositivo_id FROM vehiculos_usuarios WHERE usuario_id = $1)`,
          [user.id]
        );
      }
      return { ok: true };
    } catch (err) {
      console.error('[ALERTAS] Error marcando todas:', err);
      return reply.status(500).send({ error: 'Error actualizando alertas' });
    }
  });

  // =========================================================================
  // 4. ELIMINAR GEOCERCAS (complemento a GET/POST existentes)
  // =========================================================================
  fastify.delete('/api/geocercas/:id', async (request, reply) => {
    const user = await verificarAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    try {
      const res = user.rol === 'admin'
        ? await db.query('DELETE FROM geocercas WHERE id = $1 RETURNING id', [Number(id)])
        : await db.query('DELETE FROM geocercas WHERE id = $1 AND usuario_id = $2 RETURNING id', [Number(id), user.id]);

      if (res.rowCount === 0) {
        return reply.status(404).send({ error: 'Geocerca no encontrada o sin permisos' });
      }
      return { ok: true };
    } catch (err) {
      console.error('[GEOCERCAS] Error eliminando:', err);
      return reply.status(500).send({ error: 'Error eliminando geocerca' });
    }
  });

  // =========================================================================
  // 5. ADMINISTRACIÓN DE FLOTA / VEHÍCULOS (Solo Admin)
  // =========================================================================
  fastify.get('/api/admin/vehiculos', async (request, reply) => {
    const user = await verificarAuth(request, reply, true);
    if (!user) return;

    try {
      const [idsRes, metaRes, asigRes, ultRes] = await Promise.all([
        db.query(`
          SELECT dispositivo_id FROM vehiculos_meta
          UNION
          SELECT DISTINCT dispositivo_id FROM vehiculos_usuarios
          UNION
          SELECT DISTINCT dispositivo_id FROM telemetria
          ORDER BY dispositivo_id
        `),
        db.query('SELECT * FROM vehiculos_meta'),
        db.query(`
          SELECT vu.dispositivo_id, u.id AS usuario_id, u.username, u.rol
          FROM vehiculos_usuarios vu
          JOIN usuarios u ON u.id = vu.usuario_id
          ORDER BY u.username
        `),
        db.query(`
          SELECT
            dispositivo_id,
            MAX(timestamp) AS ultima_conexion,
            COUNT(*)::int AS total_puntos
          FROM telemetria
          GROUP BY dispositivo_id
        `)
      ]);

      const metaMap = new Map<string, any>();
      for (const m of metaRes.rows) metaMap.set(m.dispositivo_id, m);

      const asigMap = new Map<string, Array<{ id: number; username: string; rol: string }>>();
      for (const a of asigRes.rows) {
        const arr = asigMap.get(a.dispositivo_id) || [];
        arr.push({ id: a.usuario_id, username: a.username, rol: a.rol });
        asigMap.set(a.dispositivo_id, arr);
      }

      const ultMap = new Map<string, any>();
      for (const u of ultRes.rows) ultMap.set(u.dispositivo_id, u);

      const otaMap = new Map<string, any>();
      for (const d of listarDispositivosOta()) otaMap.set(d.dispositivo_id, d);

      const todosIds = new Set<string>(idsRes.rows.map((r: any) => r.dispositivo_id));
      for (const id of otaMap.keys()) todosIds.add(id);

      const vehiculos = Array.from(todosIds)
        .sort((a, b) => a.localeCompare(b))
        .map((id) => {
          const meta = metaMap.get(id);
          const ult = ultMap.get(id);
          const ota = otaMap.get(id);
          const ultimaConexion = ota?.ultimo_contacto || ult?.ultima_conexion || null;
          const enLinea = ultimaConexion ? Date.now() - new Date(ultimaConexion).getTime() < 25000 : false;
          return {
            dispositivo_id: id,
            alias: meta?.alias || '',
            placa: meta?.placa || '',
            tipo: meta?.tipo || 'Camión Blindado',
            color: meta?.color || '#06b6d4',
            limite_velocidad: Number(meta?.limite_velocidad || 80),
            notas: meta?.notas || '',
            usuarios: asigMap.get(id) || [],
            total_puntos: Number(ult?.total_puntos || 0),
            ultima_conexion: ultimaConexion,
            en_linea: enLinea,
            firmware_version: ota?.firmware_version || null,
            wifi_ssid: ota?.wifi_ssid || null,
            ip_local: ota?.ip_local || null
          };
        });

      return { vehiculos };
    } catch (err) {
      console.error('[ADMIN VEHICULOS] Error listando:', err);
      return reply.status(500).send({ error: 'Error consultando vehículos' });
    }
  });

  fastify.put('/api/admin/vehiculos/:dispositivo_id', async (request, reply) => {
    const user = await verificarAuth(request, reply, true);
    if (!user) return;

    const { dispositivo_id } = request.params as { dispositivo_id: string };
    const idLimpio = decodeURIComponent(dispositivo_id || '').trim();
    if (!idLimpio || idLimpio.length > 50) {
      return reply.status(400).send({ error: 'ID de dispositivo inválido' });
    }

    const b = (request.body as Record<string, any>) || {};
    const alias = String(b.alias || '').trim().slice(0, 100);
    const placa = String(b.placa || '').trim().slice(0, 30);
    const tipo = String(b.tipo || 'Camión Blindado').trim().slice(0, 40);
    const color = /^#[0-9a-fA-F]{6}$/.test(String(b.color || '')) ? String(b.color) : '#06b6d4';
    const limite = Math.max(10, Math.min(200, Number(b.limite_velocidad || 80)));
    const notas = String(b.notas || '').trim().slice(0, 500);

    try {
      await db.query(
        `
        INSERT INTO vehiculos_meta (dispositivo_id, alias, placa, tipo, color, limite_velocidad, notas, actualizado_en)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (dispositivo_id) DO UPDATE SET
          alias = EXCLUDED.alias,
          placa = EXCLUDED.placa,
          tipo = EXCLUDED.tipo,
          color = EXCLUDED.color,
          limite_velocidad = EXCLUDED.limite_velocidad,
          notas = EXCLUDED.notas,
          actualizado_en = NOW()
      `,
        [idLimpio, alias, placa, tipo, color, limite, notas]
      );

      if (Array.isArray(b.usuario_ids)) {
        await db.query('DELETE FROM vehiculos_usuarios WHERE dispositivo_id = $1', [idLimpio]);
        for (const uid of b.usuario_ids) {
          const numId = Number(uid);
          if (!isNaN(numId) && numId > 0) {
            await db.query(
              'INSERT INTO vehiculos_usuarios (dispositivo_id, usuario_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
              [idLimpio, numId]
            );
          }
        }
      }

      return { ok: true, dispositivo_id: idLimpio };
    } catch (err) {
      console.error('[ADMIN VEHICULOS] Error guardando:', err);
      return reply.status(500).send({ error: 'Error guardando configuración del vehículo' });
    }
  });

  // =========================================================================
  // 6. ADMINISTRACIÓN DE USUARIOS Y PERMISOS (Solo Admin)
  // =========================================================================
  fastify.get('/api/admin/usuarios', async (request, reply) => {
    const user = await verificarAuth(request, reply, true);
    if (!user) return;

    try {
      const [usersRes, asigRes] = await Promise.all([
        db.query('SELECT id, username, rol FROM usuarios ORDER BY id ASC'),
        db.query('SELECT usuario_id, dispositivo_id FROM vehiculos_usuarios ORDER BY dispositivo_id ASC')
      ]);

      const mapaVeh = new Map<number, string[]>();
      for (const row of asigRes.rows) {
        const list = mapaVeh.get(row.usuario_id) || [];
        list.push(row.dispositivo_id);
        mapaVeh.set(row.usuario_id, list);
      }

      return {
        usuarios: usersRes.rows.map((u: any) => ({
          id: u.id,
          username: u.username,
          rol: u.rol,
          vehiculos: mapaVeh.get(u.id) || []
        }))
      };
    } catch (err) {
      console.error('[ADMIN USUARIOS] Error listando:', err);
      return reply.status(500).send({ error: 'Error consultando usuarios' });
    }
  });

  fastify.post('/api/admin/usuarios', async (request, reply) => {
    const user = await verificarAuth(request, reply, true);
    if (!user) return;

    const b = (request.body as Record<string, any>) || {};
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    const rol = b.rol === 'admin' ? 'admin' : 'cliente';
    const vehiculos: string[] = Array.isArray(b.vehiculos) ? b.vehiculos.map((v: any) => String(v).trim()).filter(Boolean) : [];

    if (!username || username.length < 3 || username.length > 50 || !/^[a-z0-9._-]+$/.test(username)) {
      return reply.status(400).send({ error: 'Usuario inválido (3-50 caracteres, solo letras, números, puntos o guiones)' });
    }
    if (password.length < 12 || Buffer.byteLength(password) > 72) {
      return reply.status(400).send({ error: 'La contraseña debe tener al menos 12 caracteres y como máximo 72 bytes' });
    }

    try {
      const existe = await db.query('SELECT id FROM usuarios WHERE username = $1', [username]);
      if (existe.rows.length > 0) {
        return reply.status(409).send({ error: `El usuario "${username}" ya existe` });
      }

      const hash = await bcrypt.hash(password, 10);
      const ins = await db.query(
        'INSERT INTO usuarios (username, password_hash, rol) VALUES ($1, $2, $3) RETURNING id, username, rol',
        [username, hash, rol]
      );
      const nuevo = ins.rows[0];

      for (const devId of vehiculos) {
        await db.query(
          'INSERT INTO vehiculos_usuarios (dispositivo_id, usuario_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [devId, nuevo.id]
        );
      }

      return { ok: true, usuario: { ...nuevo, vehiculos } };
    } catch (err) {
      console.error('[ADMIN USUARIOS] Error creando:', err);
      return reply.status(500).send({ error: 'Error creando usuario' });
    }
  });

  fastify.put('/api/admin/usuarios/:id', async (request, reply) => {
    const user = await verificarAuth(request, reply, true);
    if (!user) return;

    const targetId = Number((request.params as { id: string }).id);
    if (isNaN(targetId) || targetId <= 0) {
      return reply.status(400).send({ error: 'ID de usuario inválido' });
    }

    const b = (request.body as Record<string, any>) || {};
    const rol = b.rol === 'admin' ? 'admin' : 'cliente';
    const password = b.password ? String(b.password) : '';

    try {
      // Evitar que el único admin se quite su propio rol
      if (targetId === user.id && rol !== 'admin') {
        return reply.status(400).send({ error: 'No puedes quitarte el rol de administrador a ti mismo' });
      }

      if (password.length > 0) {
        if (password.length < 12 || Buffer.byteLength(password) > 72) {
          return reply.status(400).send({ error: 'La contraseña debe tener al menos 12 caracteres y como máximo 72 bytes' });
        }
        const hash = await bcrypt.hash(password, 10);
        await db.query('UPDATE usuarios SET rol = $1, password_hash = $2 WHERE id = $3', [rol, hash, targetId]);
      } else {
        await db.query('UPDATE usuarios SET rol = $1 WHERE id = $2', [rol, targetId]);
      }

      if (Array.isArray(b.vehiculos)) {
        await db.query('DELETE FROM vehiculos_usuarios WHERE usuario_id = $1', [targetId]);
        for (const dev of b.vehiculos) {
          const devId = String(dev || '').trim();
          if (devId) {
            await db.query(
              'INSERT INTO vehiculos_usuarios (dispositivo_id, usuario_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
              [devId, targetId]
            );
          }
        }
      }

      return { ok: true };
    } catch (err) {
      console.error('[ADMIN USUARIOS] Error actualizando:', err);
      return reply.status(500).send({ error: 'Error actualizando usuario' });
    }
  });

  fastify.delete('/api/admin/usuarios/:id', async (request, reply) => {
    const user = await verificarAuth(request, reply, true);
    if (!user) return;

    const targetId = Number((request.params as { id: string }).id);
    if (isNaN(targetId) || targetId <= 0) {
      return reply.status(400).send({ error: 'ID inválido' });
    }
    if (targetId === user.id) {
      return reply.status(400).send({ error: 'No puedes eliminar tu propia cuenta activa' });
    }

    try {
      await db.query('DELETE FROM vehiculos_usuarios WHERE usuario_id = $1', [targetId]);
      await db.query('UPDATE geocercas SET usuario_id = NULL WHERE usuario_id = $1', [targetId]);
      const del = await db.query('DELETE FROM usuarios WHERE id = $1 RETURNING id', [targetId]);
      if (del.rowCount === 0) {
        return reply.status(404).send({ error: 'Usuario no encontrado' });
      }
      return { ok: true };
    } catch (err) {
      console.error('[ADMIN USUARIOS] Error eliminando:', err);
      return reply.status(500).send({ error: 'Error eliminando usuario' });
    }
  });
};
