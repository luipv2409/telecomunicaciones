import { useState, useEffect } from 'react';
import { Bell, Check, CheckCheck, Gauge, MapPin, RefreshCw, ShieldAlert } from 'lucide-react';
import { getApiUrl } from './config';

function tiempoRelativo(iso) {
  if (!iso) return '—';
  const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diff < 60) return `hace ${diff}s`;
  if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.floor(diff / 3600)} h`;
  return new Date(iso).toLocaleDateString();
}

export default function AlertasPanel({ auth, onVerEnMapa, onCambioNoLeidas }) {
  const [alertas, setAlertas] = useState([]);
  const [noLeidas, setNoLeidas] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [filtroTipo, setFiltroTipo] = useState('todas'); // todas | exceso_velocidad | geocerca
  const [soloNoLeidas, setSoloNoLeidas] = useState(false);

  const cargarAlertas = async () => {
    try {
      const qs = new URLSearchParams({
        tipo: filtroTipo,
        solo_no_leidas: soloNoLeidas ? '1' : '0',
        limite: '120'
      });
      const res = await fetch(getApiUrl(`/api/alertas?${qs.toString()}`), {
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setAlertas(Array.isArray(data.alertas) ? data.alertas : []);
      const nl = Number(data.no_leidas || 0);
      setNoLeidas(nl);
      if (onCambioNoLeidas) onCambioNoLeidas(nl);
    } catch (err) {
      console.error('Error cargando alertas:', err);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarAlertas();
    const id = setInterval(cargarAlertas, 8000);
    return () => clearInterval(id);
  }, [auth.token, filtroTipo, soloNoLeidas]);

  const marcarLeida = async (alertaId) => {
    try {
      await fetch(getApiUrl(`/api/alertas/${alertaId}/leer`), {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      cargarAlertas();
    } catch {}
  };

  const marcarTodas = async () => {
    try {
      await fetch(getApiUrl('/api/alertas/leer-todas'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      cargarAlertas();
    } catch {}
  };

  return (
    <div className="w-full h-full overflow-y-auto bg-zinc-950 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5 pb-10">
        {/* Barra superior de filtros */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111114] border border-zinc-800/80 rounded-xl p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'todas', label: 'Todas' },
              { id: 'exceso_velocidad', label: 'Velocidad' },
              { id: 'geocerca', label: 'Geocercas' }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFiltroTipo(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  filtroTipo === tab.id
                    ? 'bg-zinc-800 text-white border border-zinc-700'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}

            <label className="ml-2 flex items-center gap-2 text-xs text-zinc-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={soloNoLeidas}
                onChange={(e) => setSoloNoLeidas(e.target.checked)}
                className="w-3.5 h-3.5 accent-red-500 rounded"
              />
              <span>Solo sin leer ({noLeidas})</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            {noLeidas > 0 && (
              <button
                type="button"
                onClick={marcarTodas}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Marcar todas leídas</span>
              </button>
            )}
            <button
              type="button"
              onClick={cargarAlertas}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition-colors"
              title="Actualizar"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Lista de alertas */}
        <div className="bg-[#111114] border border-zinc-800/80 rounded-xl overflow-hidden">
          {cargando ? (
            <div className="p-10 text-center text-xs text-zinc-500">Cargando bitácora de eventos...</div>
          ) : alertas.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Bell className="w-7 h-7 text-zinc-700 mx-auto" strokeWidth={1.5} />
              <div className="text-sm font-medium text-zinc-300">Sin alertas en esta vista</div>
              <div className="text-xs text-zinc-500">
                Los eventos de exceso de velocidad y entradas a geocercas se registrarán aquí automáticamente.
              </div>
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/70">
              {alertas.map((a) => {
                const esVelocidad = a.tipo === 'exceso_velocidad';
                return (
                  <div
                    key={a.id}
                    className={`p-3.5 sm:px-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 transition-colors ${
                      a.leida ? 'bg-transparent opacity-70' : 'bg-red-500/[0.03]'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          esVelocidad
                            ? 'bg-red-500/10 border-red-500/25 text-red-400'
                            : 'bg-amber-500/10 border-amber-500/25 text-amber-400'
                        }`}
                      >
                        {esVelocidad ? <Gauge className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {!a.leida && <span className="w-1.5 h-1.5 rounded-full bg-red-500" />}
                          <span className="text-xs font-semibold text-white">{a.dispositivo_id}</span>
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                            {esVelocidad ? 'Velocidad' : 'Geocerca'}
                          </span>
                          <span className="text-[11px] font-mono text-zinc-500">
                            {tiempoRelativo(a.timestamp)} · {new Date(a.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-300 mt-1">{a.mensaje}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {a.lo !== null && a.la !== null && onVerEnMapa && (
                        <button
                          type="button"
                          onClick={() => onVerEnMapa({ lo: Number(a.lo), la: Number(a.la), dispositivo_id: a.dispositivo_id })}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white transition-colors"
                        >
                          <MapPin className="w-3 h-3 text-red-400" />
                          <span>Ubicar</span>
                        </button>
                      )}
                      {!a.leida && (
                        <button
                          type="button"
                          onClick={() => marcarLeida(a.id)}
                          className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-emerald-400 transition-colors"
                          title="Marcar como leída"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
