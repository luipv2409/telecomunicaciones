import { useEffect, useState } from 'react';
import { getApiUrl } from './config';

export default function OtaManager({ auth }) {
  const [equipos, setEquipos] = useState([]);
  const [estado, setEstado] = useState('Cargando inventario…');

  useEffect(() => {
    let vigente = true;
    const controlador = new AbortController();

    async function actualizar() {
      try {
        const res = await fetch(getApiUrl('/api/ota/info'), {
          headers: { Authorization: `Bearer ${auth.token}` },
          signal: controlador.signal
        });
        if (!res.ok) throw new Error('Inventario no disponible');
        const datos = await res.json();
        if (!vigente) return;
        setEquipos(datos.dispositivos);
        setEstado(datos.dispositivos.length ? '' : 'Todavía no hay equipos con versión reportada.');
      } catch (error) {
        if (vigente && error.name !== 'AbortError') setEstado(error.message);
      }
    }

    actualizar();
    const intervalo = setInterval(actualizar, 5000);
    return () => {
      vigente = false;
      clearInterval(intervalo);
      controlador.abort();
    };
  }, [auth.token]);

  return (
    <section className="flex-1 overflow-auto bg-zinc-950 p-4 text-zinc-100 sm:p-6">
      <h1 className="text-xl font-semibold">Firmware de la flota</h1>
      <p className="mt-2 text-sm text-zinc-400">Carga manual por USB. La versión aparece cuando el equipo vuelve a transmitir.</p>
      {estado && <p role="status" className="mt-6 text-sm text-zinc-400">{estado}</p>}
      {equipos.length > 0 && (
        <div className="mt-6 overflow-auto rounded-lg border border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-900 text-zinc-400">
              <tr>
                <th scope="col" className="p-3">Equipo</th>
                <th scope="col" className="p-3">Versión</th>
                <th scope="col" className="p-3">Último contacto</th>
                <th scope="col" className="p-3">Señal Wi-Fi</th>
              </tr>
            </thead>
            <tbody>
              {equipos.map(equipo => (
                <tr key={equipo.dispositivo_id} className="border-t border-zinc-800">
                  <th scope="row" className="p-3 font-medium">{equipo.dispositivo_id}</th>
                  <td className="p-3 font-mono">{equipo.firmware_version}</td>
                  <td className="p-3">{new Date(equipo.ultimo_contacto).toLocaleString()}</td>
                  <td className="p-3">{equipo.wifi_rssi === null ? '—' : `${equipo.wifi_rssi} dBm`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
