import { useState, useEffect } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from 'recharts';
import {
  Route,
  Clock,
  Gauge,
  AlertTriangle,
  Download,
  RefreshCw,
  Thermometer,
  Activity
} from 'lucide-react';
import { getApiUrl } from './config';

function formatearMinutos(min) {
  const m = Math.round(Number(min || 0));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h ${rem}m`;
}

function TooltipMinimal({ active, payload, label }) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="bg-[#111114]/95 border border-zinc-800 rounded-lg px-3 py-2 shadow-xl text-xs">
      <div className="font-mono text-[11px] text-zinc-400 mb-1.5 border-b border-zinc-800 pb-1">{label}</div>
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
              {entry.name}
            </span>
            <span className="font-mono font-semibold text-white tabular-nums">
              {entry.value} {entry.unit || ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard({ auth }) {
  const [rango, setRango] = useState('24h');
  const [dispositivo, setDispositivo] = useState('todos');
  const [dispositivosLista, setDispositivosLista] = useState([]);
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [exportando, setExportando] = useState(false);

  const cargarDispositivos = async () => {
    try {
      const res = await fetch(getApiUrl('/api/flota/dispositivos'), {
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (res.ok) {
        const list = await res.json();
        setDispositivosLista(Array.isArray(list) ? list : []);
      }
    } catch {}
  };

  const cargarResumen = async () => {
    try {
      const qs = new URLSearchParams({ rango, dispositivo_id: dispositivo });
      const res = await fetch(getApiUrl(`/api/analytics/resumen?${qs.toString()}`), {
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (!res.ok) return;
      const json = await res.json();
      setDatos(json);
    } catch (err) {
      console.error('Error cargando analítica:', err);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarDispositivos();
  }, [auth.token]);

  useEffect(() => {
    setCargando(true);
    cargarResumen();
    const id = setInterval(cargarResumen, 15000);
    return () => clearInterval(id);
  }, [auth.token, rango, dispositivo]);

  const exportarCsv = async () => {
    setExportando(true);
    try {
      const qs = new URLSearchParams({ rango, dispositivo_id: dispositivo });
      const res = await fetch(getApiUrl(`/api/analytics/export?${qs.toString()}`), {
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (!res.ok) throw new Error('Error exportando');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tracemin_${dispositivo}_${rango}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
    } finally {
      setExportando(false);
    }
  };

  const kpis = datos?.kpis || {};
  const series = datos?.series || [];
  const actividad = datos?.actividad || [];
  const vehiculos = datos?.vehiculos || [];
  const limiteVel = datos?.limite_velocidad || 80;

  return (
    <div className="w-full h-full overflow-y-auto bg-zinc-950 p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-5 pb-12">
        {/* Barra de filtros */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111114] border border-zinc-800/80 rounded-xl p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={dispositivo}
              onChange={(e) => setDispositivo(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-zinc-600 font-medium"
            >
              <option value="todos">Toda la flota</option>
              {dispositivosLista.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>

            <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
              {[
                { id: '24h', label: '24 horas' },
                { id: '7d', label: '7 días' },
                { id: '30d', label: '30 días' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRango(opt.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                    rango === opt.id
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportarCsv}
              disabled={exportando || !kpis.total_puntos}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-xs text-zinc-200 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-zinc-400" />
              <span>{exportando ? 'Exportando...' : 'Exportar CSV'}</span>
            </button>
            <button
              type="button"
              onClick={cargarResumen}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition-colors"
              title="Actualizar métricas"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Fila de 4 KPIs minimalistas */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Distancia recorrida</span>
              <Route className="w-4 h-4 text-zinc-500" strokeWidth={1.7} />
            </div>
            <div className="text-2xl font-mono font-bold text-white tabular-nums">
              {Number(kpis.distancia_km || 0).toFixed(2)}{' '}
              <span className="text-xs font-normal text-zinc-500">km</span>
            </div>
            <div className="text-[11px] text-zinc-500 mt-1.5 font-mono tabular-nums">
              {(kpis.total_puntos || 0).toLocaleString()} muestras registradas
            </div>
          </div>

          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Operación vs. Ralentí</span>
              <Clock className="w-4 h-4 text-zinc-500" strokeWidth={1.7} />
            </div>
            <div className="text-2xl font-mono font-bold text-white tabular-nums">
              {formatearMinutos(kpis.tiempo_movimiento_min)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1.5 font-mono tabular-nums">
              Detenido: {formatearMinutos(kpis.tiempo_detenido_min)}
            </div>
          </div>

          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Velocidad máx. / prom.</span>
              <Gauge className="w-4 h-4 text-zinc-500" strokeWidth={1.7} />
            </div>
            <div className="text-2xl font-mono font-bold text-white tabular-nums">
              {Number(kpis.vel_max || 0).toFixed(1)}{' '}
              <span className="text-xs font-normal text-zinc-500">km/h</span>
            </div>
            <div className="text-[11px] text-zinc-500 mt-1.5 font-mono tabular-nums">
              En marcha: {Number(kpis.vel_prom_movimiento || 0).toFixed(1)} km/h · Límite {limiteVel}
            </div>
          </div>

          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Alertas del periodo</span>
              <AlertTriangle className={`w-4 h-4 ${kpis.total_alertas > 0 ? 'text-red-400' : 'text-zinc-500'}`} strokeWidth={1.7} />
            </div>
            <div className="text-2xl font-mono font-bold text-white tabular-nums">
              {kpis.total_alertas || 0}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1.5 font-mono tabular-nums">
              Vel: {kpis.alertas_velocidad || 0} · Geocerca: {kpis.alertas_geocerca || 0}
            </div>
          </div>
        </div>

        {/* Gráficos principales */}
        {cargando && !datos ? (
          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl p-12 text-center text-xs text-zinc-500">
            Calculando series temporales en TimescaleDB...
          </div>
        ) : series.length === 0 ? (
          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl p-12 text-center space-y-2">
            <Activity className="w-7 h-7 text-zinc-700 mx-auto" />
            <div className="text-sm font-medium text-zinc-300">Sin telemetría en este periodo</div>
            <div className="text-xs text-zinc-500">Prueba cambiando el rango a 7 días o 30 días.</div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Gráfico 1: Perfil de Velocidad */}
            <div className="lg:col-span-7 bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">Perfil de Velocidad</h2>
                  <p className="text-[11px] text-zinc-500">Picos máximos vs. promedio por intervalo</p>
                </div>
                <span className="text-[11px] font-mono text-zinc-500">Límite: {limiteVel} km/h</span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <defs>
                      <linearGradient id="gradVelMax" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradVelProm" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#38bdf8" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                    <XAxis dataKey="etiqueta" stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} minTickGap={24} />
                    <YAxis stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} />
                    <Tooltip content={<TooltipMinimal />} />
                    <ReferenceLine y={limiteVel} stroke="#dc2626" strokeDasharray="4 4" strokeOpacity={0.65} />
                    <Area type="monotone" dataKey="vel_max" name="Máxima" unit="km/h" stroke="#ef4444" strokeWidth={1.8} fill="url(#gradVelMax)" />
                    <Area type="monotone" dataKey="vel_prom" name="Promedio" unit="km/h" stroke="#38bdf8" strokeWidth={1.6} fill="url(#gradVelProm)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Gráfico 2: Salud del Hardware ESP32 */}
            <div className="lg:col-span-5 bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-white flex items-center gap-1.5">
                    <Thermometer className="w-3.5 h-3.5 text-zinc-400" />
                    Salud del Hardware (ESP32)
                  </h2>
                  <p className="text-[11px] text-zinc-500">Temperatura del silicio (°C) y batería (%)</p>
                </div>
                <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                  Prom: {kpis.temp_prom}°C · {kpis.voltaje_prom}V
                </span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={series} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                    <XAxis dataKey="etiqueta" stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} minTickGap={28} />
                    <YAxis yAxisId="left" stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} />
                    <YAxis yAxisId="right" orientation="right" domain={[0, 100]} stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} />
                    <Tooltip content={<TooltipMinimal />} />
                    <Line yAxisId="left" type="monotone" dataKey="temperatura" name="Temp" unit="°C" stroke="#f59e0b" strokeWidth={1.8} dot={false} />
                    <Line yAxisId="right" type="monotone" dataKey="bateria" name="Batería" unit="%" stroke="#10b981" strokeWidth={1.8} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Gráfico 3: Actividad por Franja */}
            <div className="lg:col-span-12 bg-[#111114] border border-zinc-800/80 rounded-xl p-4">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Actividad por {rango === '24h' ? 'Hora' : 'Día'}
                  </h2>
                  <p className="text-[11px] text-zinc-500">Volumen de transmisión de paquetes telemétricos</p>
                </div>
                <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                  Vibración máx: {kpis.vibracion_max} G
                </span>
              </div>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={actividad} margin={{ top: 6, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                    <XAxis dataKey="franja" stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} />
                    <YAxis stroke="#52525b" tick={{ fontSize: 10, fill: '#71717a' }} />
                    <Tooltip content={<TooltipMinimal />} />
                    <Bar dataKey="puntos" name="Paquetes" fill="#3f3f46" activeBar={{ fill: '#ef4444' }} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {/* Tabla resumen por vehículo */}
        {vehiculos.length > 0 && (
          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Desglose por Vehículo</h2>
              <span className="text-[11px] font-mono text-zinc-500">{vehiculos.length} activos en el rango</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800/80 text-[10px] uppercase tracking-wider text-zinc-500">
                    <th className="py-2.5 px-4 font-semibold">Vehículo</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Distancia</th>
                    <th className="py-2.5 px-4 font-semibold text-right">En marcha</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Vel. Máx</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Vel. Prom</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Temp. Máx</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Batería</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Último dato</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 font-mono tabular-nums">
                  {vehiculos.map((v) => (
                    <tr
                      key={v.dispositivo_id}
                      onClick={() => setDispositivo(v.dispositivo_id)}
                      className="hover:bg-zinc-900/70 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-sans">
                        <div className="flex items-center gap-2.5">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: v.color || '#06b6d4' }} />
                          <div>
                            <div className="font-semibold text-white">{v.alias || v.dispositivo_id}</div>
                            {(v.alias || v.placa) && (
                              <div className="text-[10px] font-mono text-zinc-500">
                                {v.dispositivo_id}{v.placa ? ` · ${v.placa}` : ''}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right text-zinc-200">{v.distancia_km.toFixed(2)} km</td>
                      <td className="py-3 px-4 text-right text-zinc-400">{formatearMinutos(v.tiempo_movimiento_min)}</td>
                      <td className="py-3 px-4 text-right text-zinc-200">{v.vel_max.toFixed(1)} km/h</td>
                      <td className="py-3 px-4 text-right text-zinc-400">{v.vel_prom.toFixed(1)} km/h</td>
                      <td className="py-3 px-4 text-right text-amber-400">{v.temp_max.toFixed(1)} °C</td>
                      <td className="py-3 px-4 text-right text-emerald-400">{v.bateria_prom}%</td>
                      <td className="py-3 px-4 text-right text-zinc-500 text-[11px]">
                        {v.ultima_vez ? new Date(v.ultima_vez).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
