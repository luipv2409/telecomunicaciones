import { FastifyPluginAsync } from 'fastify';
import { exigirSesion } from './acceso';

type Equipo = {
  dispositivo_id: string;
  firmware_version: string;
  sketch_md5: string;
  wifi_rssi: number | null;
  ultimo_contacto: string;
};

const equipos = new Map<string, Equipo>();

export function listarDispositivosOta() {
  return [...equipos.values()];
}

export function registrarHeartbeatOta(dispositivoId: string, cuerpo: Record<string, unknown>) {
  const version = typeof cuerpo.firmware_version === 'string' ? cuerpo.firmware_version.trim().slice(0, 48) : '';
  if (!version) return;

  const sensores = cuerpo.sensores_extra as { wifi_rssi?: unknown } | undefined;
  const rssi = sensores?.wifi_rssi;
  const equipo: Equipo = {
    dispositivo_id: dispositivoId,
    firmware_version: version,
    sketch_md5: /^[0-9a-f]{32}$/i.test(String(cuerpo.sketch_md5 ?? '')) ? String(cuerpo.sketch_md5) : '',
    wifi_rssi: typeof rssi === 'number' && Number.isFinite(rssi) ? rssi : null,
    ultimo_contacto: new Date().toISOString()
  };
  equipos.set(dispositivoId, equipo);
}

export const rutasOta: FastifyPluginAsync = async fastify => {
  fastify.get('/api/ota/info', async (request, reply) => {
    if (!await exigirSesion(request, reply, true)) return;
    return { modo: 'manual', dispositivos: listarDispositivosOta() };
  });

  fastify.get('/api/ota/check', async () => ({ actualizar: false, motivo: 'Carga manual' }));
};
