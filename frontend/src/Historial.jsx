import { useState, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ResponsiveContainer, AreaChart, Area, Tooltip } from 'recharts';
import { Play, Pause, Search } from 'lucide-react';
import { getApiUrl } from './config';
import { ESTILO_MAPA_TACTICO, aplicarCapaMapa } from './mapStyle';

const obtenerFechaLocalISO = (d = new Date()) => {
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 16);
};

export default function Historial({ auth }) {
  const contenedorMapa = useRef(null);
  const referenciaMapa = useRef(null);
  const markerRef = useRef(null);

  const [dispositivos, setDispositivos] = useState([]);
  const [seleccionado, setSeleccionado] = useState('');
  const [inicio, setInicio] = useState(obtenerFechaLocalISO(new Date(Date.now() - 24 * 60 * 60 * 1000)));
  const [fin, setFin] = useState(obtenerFechaLocalISO(new Date()));
  const [historial, setHistorial] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [indice, setIndice] = useState(0);
  const [reproduciendo, setReproduciendo] = useState(false);
  const [velocidadRepro, setVelocidadRepro] = useState(1);
  const [capaActiva, setCapaActiva] = useState('oscuro');

  useEffect(() => {
    if (!contenedorMapa.current) return;

    const mapa = new maplibregl.Map({
      container: contenedorMapa.current,
      style: ESTILO_MAPA_TACTICO,
      center: [-66.16, -17.39],
      zoom: 13
    });

    referenciaMapa.current = mapa;
    mapa.addControl(new maplibregl.NavigationControl(), 'top-right');

    mapa.on('load', () => {
      mapa.addSource('ruta-historial', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });

      mapa.addLayer({
        id: 'capa-ruta-historial',
        type: 'line',
        source: 'ruta-historial',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#38bdf8',
          'line-width': 3.5,
          'line-dasharray': [2.5, 1.8],
          'line-opacity': 0.9
        }
      });

      const el = document.createElement('div');
      el.style.width = '28px';
      el.style.height = '28px';
      el.style.backgroundColor = '#111114';
      el.style.border = '2px solid #ef4444';
      el.style.borderRadius = '50%';
      el.style.display = 'flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.boxShadow = '0 0 12px rgba(239, 68, 68, 0.55)';

      const img = document.createElement('img');
      img.src = '/camion.svg';
      img.style.width = '15px';
      img.style.height = '15px';
      img.style.filter = 'invert(1)';
      el.appendChild(img);

      markerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([-66.16, -17.39])
        .addTo(mapa);

      const fetchDispositivos = async () => {
        try {
          const res = await fetch(getApiUrl('/api/flota/dispositivos'), {
            headers: { Authorization: `Bearer ${auth.token}` }
          });
          const data = await res.json();
          if (Array.isArray(data)) {
            setDispositivos(data);
            if (data.length > 0) setSeleccionado(data[0]);
          }
        } catch (err) {
          console.error('Error fetching dispositivos:', err);
        }
      };
      fetchDispositivos();
    });

    return () => mapa.remove();
  }, []);

  const buscarHistorial = async () => {
    if (!seleccionado) return;
    setCargando(true);
    setReproduciendo(false);
    setIndice(0);
    try {
      const isostart = new Date(inicio).toISOString();
      const isoend = new Date(fin).toISOString();
      const res = await fetch(
        getApiUrl(`/api/flota/historial?dispositivo_id=${encodeURIComponent(seleccionado)}&inicio=${isostart}&fin=${isoend}`),
        { headers: { Authorization: `Bearer ${auth.token}` } }
      );
      const data = await res.json();
      const lista = Array.isArray(data) ? data : [];
      setHistorial(lista);

      if (lista.length > 0 && referenciaMapa.current) {
        const coords = lista.map((d) => [parseFloat(d.lo), parseFloat(d.la)]);

        const calcularDist = (c1, c2) => {
          const R = 6371000;
          const dLat = ((c2[1] - c1[1]) * Math.PI) / 180;
          const dLon = ((c2[0] - c1[0]) * Math.PI) / 180;
          const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos((c1[1] * Math.PI) / 180) * Math.cos((c2[1] * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
          return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        };

        const segmentos = [];
        let segActual = [];
        for (let i = 0; i < coords.length; i++) {
          const c = coords[i];
          if (segActual.length === 0) {
            segActual.push(c);
          } else {
            const d = calcularDist(segActual[segActual.length - 1], c);
            if (d > 250) {
              segmentos.push(segActual.length > 1 ? segActual : [segActual[0], segActual[0]]);
              segActual = [c];
            } else {
              segActual.push(c);
            }
          }
        }
        if (segActual.length > 0) {
          segmentos.push(segActual.length > 1 ? segActual : [segActual[0], segActual[0]]);
        }

        const src = referenciaMapa.current.getSource('ruta-historial');
        if (src) {
          src.setData({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: segmentos }, properties: {} }]
          });
        }

        const bounds = coords.reduce(
          (b, coord) => b.extend(coord),
          new maplibregl.LngLatBounds(coords[0], coords[0])
        );
        referenciaMapa.current.fitBounds(bounds, { padding: 60, maxZoom: 16 });
        markerRef.current?.setLngLat(coords[0]);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (historial.length > 0 && markerRef.current && referenciaMapa.current) {
      const punto = historial[indice];
      if (punto) {
        const coord = [parseFloat(punto.lo), parseFloat(punto.la)];
        markerRef.current.setLngLat(coord);
        referenciaMapa.current.panTo(coord, { duration: 180 });
      }
    }
  }, [indice, historial]);

  useEffect(() => {
    if (!reproduciendo || historial.length < 2) return;
    const ms = Math.max(60, Math.round(400 / velocidadRepro));
    const timer = setInterval(() => {
      setIndice((prev) => {
        if (prev >= historial.length - 1) {
          setReproduciendo(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => clearInterval(timer);
  }, [reproduciendo, velocidadRepro, historial.length]);

  const cambiarCapa = (tipo) => {
    setCapaActiva(tipo);
    aplicarCapaMapa(referenciaMapa.current, tipo);
  };

  const sparklineData = historial.length > 0
    ? historial.filter((_, i) => historial.length <= 120 || i % Math.ceil(historial.length / 120) === 0).map((p) => ({
        hora: new Date(p.timestamp).toLocaleTimeString(),
        velocidad: Number(p.velocidad || 0)
      }))
    : [];

  return (
    <div className="w-full h-full relative bg-zinc-950 flex flex-col">
      {/* Barra de búsqueda minimalista */}
      <div className="bg-[#111114] border-b border-zinc-800/80 px-4 py-2.5 flex flex-wrap gap-2.5 items-center z-20">
        <select
          value={seleccionado}
          onChange={(e) => setSeleccionado(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 text-zinc-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-zinc-600"
        >
          {dispositivos.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
          {dispositivos.length === 0 && <option value="">Cargando...</option>}
        </select>

        <input
          type="datetime-local"
          value={inicio}
          onChange={(e) => setInicio(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 text-zinc-200 px-2.5 py-1.5 rounded-lg text-xs focus:outline-none focus:border-zinc-600"
        />
        <span className="text-zinc-600 text-xs">→</span>
        <input
          type="datetime-local"
          value={fin}
          onChange={(e) => setFin(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 text-zinc-200 px-2.5 py-1.5 rounded-lg text-xs focus:outline-none focus:border-zinc-600"
        />

        <button
          type="button"
          onClick={buscarHistorial}
          disabled={cargando}
          className="flex items-center gap-1.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
          <span>{cargando ? 'Buscando...' : 'Consultar'}</span>
        </button>

        {historial.length > 0 && (
          <span className="ml-auto text-[11px] font-mono text-zinc-500 tabular-nums">
            {historial.length} puntos encontrados
          </span>
        )}
      </div>

      {/* Mapa */}
      <div className="flex-1 relative">
        <div ref={contenedorMapa} className="absolute inset-0 w-full h-full" />

        <div className="absolute top-3 right-12 z-20 flex bg-[#111114]/90 backdrop-blur-md border border-zinc-800 rounded-lg p-0.5">
          {[
            { id: 'oscuro', label: 'Táctico' },
            { id: 'satelital', label: 'Satélite' },
            { id: 'calles', label: 'Calles' }
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => cambiarCapa(c.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                capaActiva === c.id ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Reproductor + Minigráfico de velocidad */}
      {historial.length > 0 && (
        <div className="bg-[#111114] border-t border-zinc-800/80 px-4 py-3 z-20 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReproduciendo(!reproduciendo)}
                className="w-8 h-8 rounded-lg bg-red-600 hover:bg-red-500 text-white flex items-center justify-center transition-colors"
                title={reproduciendo ? 'Pausar' : 'Reproducir recorrido'}
              >
                {reproduciendo ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5 text-[11px] font-mono">
                {[1, 3, 6].map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => setVelocidadRepro(x)}
                    className={`px-2 py-0.5 rounded ${velocidadRepro === x ? 'bg-zinc-800 text-white' : 'text-zinc-500'}`}
                  >
                    {x}x
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs font-mono text-zinc-200 tabular-nums">
              {new Date(historial[indice].timestamp).toLocaleString()} ·{' '}
              <span className="text-sky-400 font-semibold">{Number(historial[indice].velocidad || 0).toFixed(1)} km/h</span> ·{' '}
              <span className="text-emerald-400">{Number(historial[indice].bateria || 100).toFixed(0)}%</span>
            </div>

            <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
              {indice + 1} / {historial.length}
            </div>
          </div>

          <input
            type="range"
            min="0"
            max={historial.length - 1}
            value={indice}
            onChange={(e) => {
              setReproduciendo(false);
              setIndice(parseInt(e.target.value, 10));
            }}
            className="w-full accent-red-500 cursor-pointer h-1.5"
          />

          {sparklineData.length > 2 && (
            <div className="h-12 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={sparklineData} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
                  <Tooltip
                    content={({ active, payload }) =>
                      active && payload?.length ? (
                        <div className="bg-zinc-950 border border-zinc-800 px-2 py-1 rounded text-[10px] font-mono text-zinc-200">
                          {payload[0].payload.hora}: {payload[0].value} km/h
                        </div>
                      ) : null
                    }
                  />
                  <Area type="monotone" dataKey="velocidad" stroke="#38bdf8" strokeWidth={1.5} fill="#38bdf8" fillOpacity={0.14} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
