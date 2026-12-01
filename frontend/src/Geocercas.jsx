import { useState, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Plus, Trash2, Check, X, Pentagon, Undo2 } from 'lucide-react';
import { getApiUrl } from './config';
import { ESTILO_MAPA_TACTICO, aplicarCapaMapa } from './mapStyle';

export default function Geocercas({ auth }) {
  const contenedorMapa = useRef(null);
  const referenciaMapa = useRef(null);
  const creandoRef = useRef(false);

  const [geocercas, setGeocercas] = useState([]);
  const [puntos, setPuntos] = useState([]);
  const [nombre, setNombre] = useState('');
  const [creando, setCreando] = useState(false);
  const [capaActiva, setCapaActiva] = useState('oscuro');
  const [mensaje, setMensaje] = useState(null);

  useEffect(() => {
    creandoRef.current = creando;
    if (referenciaMapa.current) {
      referenciaMapa.current.getCanvas().style.cursor = creando ? 'crosshair' : '';
    }
  }, [creando]);

  const actualizarDibujo = (pts) => {
    const mapa = referenciaMapa.current;
    if (!mapa) return;
    const src = mapa.getSource('dibujo');
    if (!src) return;

    if (!pts || pts.length === 0) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    let geom = null;
    if (pts.length === 1) geom = { type: 'Point', coordinates: pts[0] };
    else if (pts.length === 2) geom = { type: 'LineString', coordinates: pts };
    else geom = { type: 'Polygon', coordinates: [[...pts, pts[0]]] };

    src.setData({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: geom, properties: {} }]
    });
  };

  const dibujarGeocercasGuardadas = (lista) => {
    const mapa = referenciaMapa.current;
    if (!mapa) return;
    const features = lista.map((gc) => ({
      type: 'Feature',
      properties: { id: gc.id, nombre: gc.nombre },
      geometry: gc.poligono
    }));

    try {
      if (!mapa.getSource('geocercas-guardadas')) {
        mapa.addSource('geocercas-guardadas', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features }
        });
        mapa.addLayer({
          id: 'geocercas-guardadas-fill',
          type: 'fill',
          source: 'geocercas-guardadas',
          paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0.16 }
        });
        mapa.addLayer({
          id: 'geocercas-guardadas-line',
          type: 'line',
          source: 'geocercas-guardadas',
          paint: { 'line-color': '#38bdf8', 'line-width': 2 }
        });

        mapa.on('click', 'geocercas-guardadas-fill', (e) => {
          if (creandoRef.current) return;
          new maplibregl.Popup({ className: 'dark-hud-popup' })
            .setLngLat(e.lngLat)
            .setHTML(`<div style="font-size:12px;font-weight:600;color:#f4f4f5">${e.features[0].properties.nombre}</div>`)
            .addTo(mapa);
        });
      } else {
        mapa.getSource('geocercas-guardadas').setData({
          type: 'FeatureCollection',
          features
        });
      }
    } catch {}
  };

  const cargarGeocercas = async () => {
    try {
      const res = await fetch(getApiUrl('/api/geocercas'), {
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setGeocercas(Array.isArray(data) ? data : []);
      if (referenciaMapa.current) dibujarGeocercasGuardadas(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error(e);
    }
  };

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
      mapa.addSource('dibujo', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });
      mapa.addLayer({
        id: 'dibujo-fill',
        type: 'fill',
        source: 'dibujo',
        paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.25 }
      });
      mapa.addLayer({
        id: 'dibujo-line',
        type: 'line',
        source: 'dibujo',
        paint: { 'line-color': '#ef4444', 'line-width': 2.5, 'line-dasharray': [2, 1.5] }
      });

      cargarGeocercas();
    });

    mapa.on('click', (e) => {
      if (creandoRef.current) {
        setPuntos((prev) => {
          const nuevos = [...prev, [e.lngLat.lng, e.lngLat.lat]];
          actualizarDibujo(nuevos);
          return nuevos;
        });
      }
    });

    return () => mapa.remove();
  }, []);

  const cambiarCapa = (tipo) => {
    setCapaActiva(tipo);
    aplicarCapaMapa(referenciaMapa.current, tipo);
  };

  const iniciarDibujo = () => {
    setMensaje(null);
    setCreando(true);
    setPuntos([]);
    actualizarDibujo([]);
  };

  const cancelarDibujo = () => {
    setCreando(false);
    setPuntos([]);
    setNombre('');
    actualizarDibujo([]);
  };

  const deshacerPunto = () => {
    setPuntos((prev) => {
      const next = prev.slice(0, -1);
      actualizarDibujo(next);
      return next;
    });
  };

  const guardarGeocerca = async () => {
    if (puntos.length < 3) {
      setMensaje('Marca al menos 3 vértices en el mapa para cerrar la zona.');
      return;
    }
    if (!nombre.trim()) {
      setMensaje('Escribe un nombre para identificar la geocerca.');
      return;
    }

    const poligono = {
      type: 'Polygon',
      coordinates: [[...puntos, puntos[0]]]
    };

    try {
      const res = await fetch(getApiUrl('/api/geocercas'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`
        },
        body: JSON.stringify({ nombre: nombre.trim(), poligono })
      });
      if (res.ok) {
        setMensaje(null);
        cancelarDibujo();
        cargarGeocercas();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const eliminarGeocerca = async (gc) => {
    if (!window.confirm(`¿Eliminar la geocerca "${gc.nombre}"?`)) return;
    try {
      const res = await fetch(getApiUrl(`/api/geocercas/${gc.id}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (res.ok) cargarGeocercas();
    } catch (e) {
      console.error(e);
    }
  };

  const centrarEnGeocerca = (gc) => {
    const mapa = referenciaMapa.current;
    if (!mapa || !gc.poligono?.coordinates?.[0]) return;
    const coords = gc.poligono.coordinates[0];
    if (coords.length === 0) return;
    const bounds = coords.reduce(
      (b, c) => b.extend(c),
      new maplibregl.LngLatBounds(coords[0], coords[0])
    );
    mapa.fitBounds(bounds, { padding: 80, maxZoom: 16 });
  };

  return (
    <div className="w-full h-full relative bg-zinc-950 flex flex-col">
      {/* Barra superior compacta */}
      <div className="bg-[#111114] border-b border-zinc-800/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 z-20">
        {!creando ? (
          <>
            <div className="text-xs text-zinc-400">
              <span className="font-mono text-zinc-200 font-semibold">{geocercas.length}</span> zonas activas
            </div>
            <button
              type="button"
              onClick={iniciarDibujo}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva Geocerca</span>
            </button>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2 w-full">
            <input
              type="text"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Nombre de la zona (ej. Planta Central)"
              className="flex-1 min-w-[200px] bg-zinc-950 border border-zinc-700 text-white px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-zinc-500"
            />
            <span className="text-[11px] font-mono text-zinc-400 px-2">
              {puntos.length} vértices
            </span>
            <button
              type="button"
              onClick={deshacerPunto}
              disabled={puntos.length === 0}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-zinc-300"
              title="Deshacer último punto"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={guardarGeocerca}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Guardar</span>
            </button>
            <button
              type="button"
              onClick={cancelarDibujo}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancelar</span>
            </button>
          </div>
        )}
      </div>

      {mensaje && (
        <div className="bg-red-950/80 border-b border-red-800 px-4 py-2 text-xs text-red-200 z-20">
          {mensaje}
        </div>
      )}

      {/* Mapa + panel flotante de geocercas */}
      <div className="flex-1 relative">
        <div ref={contenedorMapa} className="absolute inset-0 w-full h-full" />

        {/* Selector de estilo */}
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

        {/* Lista flotante de geocercas */}
        <div className="absolute top-3 left-3 w-64 max-h-[70%] flex flex-col bg-[#111114]/92 backdrop-blur-md border border-zinc-800 rounded-xl shadow-2xl z-20 overflow-hidden">
          <div className="px-3 py-2.5 border-b border-zinc-800/80 text-xs font-semibold text-zinc-200 flex items-center gap-2">
            <Pentagon className="w-3.5 h-3.5 text-sky-400" />
            <span>Zonas Registradas</span>
          </div>
          <div className="overflow-y-auto divide-y divide-zinc-800/60">
            {geocercas.length === 0 ? (
              <div className="p-4 text-[11px] text-zinc-500 text-center">Sin geocercas creadas</div>
            ) : (
              geocercas.map((gc) => (
                <div
                  key={gc.id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-900/70 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => centrarEnGeocerca(gc)}
                    className="text-xs text-zinc-200 hover:text-white text-left truncate flex-1 font-medium"
                  >
                    {gc.nombre}
                  </button>
                  <button
                    type="button"
                    onClick={() => eliminarGeocerca(gc)}
                    className="p-1 rounded text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition-colors"
                    title="Eliminar geocerca"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
