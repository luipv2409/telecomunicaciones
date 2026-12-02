import { Suspense, lazy, useState, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Radio,
  Settings,
  Smartphone,
  SlidersHorizontal,
  Crosshair,
  Eraser,
  Wifi,
  Cpu,
  Radar,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  LogIn
} from 'lucide-react';
import AppShell from './AppShell';
import Simulador from './Simulador';
import AlertasPanel from './AlertasPanel';
import ConfigModal from './ConfigModal';
import DetalleVehiculoModal from './DetalleVehiculoModal';
import { getApiUrl, getWsUrl, getConfig, getSubpath } from './config';
import { ESTILO_MAPA_TACTICO, aplicarCapaMapa } from './mapStyle';

const Dashboard = lazy(() => import('./Dashboard'));
const Historial = lazy(() => import('./Historial'));
const Geocercas = lazy(() => import('./Geocercas'));
const FlotaUsuarios = lazy(() => import('./FlotaUsuarios'));
const OtaManager = lazy(() => import('./OtaManager'));

function Login({ onLogin, alIrSimulador, alAbrirConfig }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setCargando(true);
    try {
      const res = await fetch(getApiUrl('/api/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const text = await res.text();
      let data = {};
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error('Respuesta inválida del servidor. Revisa la configuración de red.');
      }
      if (!res.ok) throw new Error(data.error || 'Credenciales incorrectas');
      onLogin(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="w-full h-screen bg-zinc-950 flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <button
        type="button"
        onClick={alAbrirConfig}
        className="absolute top-4 right-4 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-400 hover:text-white transition-colors"
      >
        <Settings className="w-3.5 h-3.5" />
        <span>Servidor</span>
      </button>

      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center">
            <Radio className="w-5 h-5 text-red-500" strokeWidth={2.2} />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">TRACE-MIN</h1>
          <p className="text-xs text-zinc-500">Plataforma de Telemetría y Gestión de Flota</p>
        </div>

        <div className="bg-[#111114] border border-zinc-800/90 rounded-2xl p-6 shadow-2xl space-y-4">
          {error && (
            <div className="bg-red-950/60 border border-red-800/80 text-red-300 px-3 py-2.5 rounded-lg text-xs">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Usuario</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
                placeholder="admin"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-zinc-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Contraseña</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="••••••"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-zinc-600"
              />
            </div>

            <button
              type="submit"
              disabled={cargando}
              className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold py-2.5 px-4 rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
            >
              <LogIn className="w-4 h-4" />
              <span>{cargando ? 'Verificando...' : 'Ingresar'}</span>
            </button>
          </form>

          <div className="pt-3 border-t border-zinc-800/80 text-[11px] text-zinc-500 text-center">
            Demo: <span className="font-mono text-zinc-400">admin</span> / <span className="font-mono text-zinc-400">cliente1</span> (clave: <span className="font-mono text-zinc-400">1234</span>)
          </div>
        </div>

        <button
          type="button"
          onClick={alIrSimulador}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-zinc-900/70 hover:bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white transition-colors"
        >
          <Smartphone className="w-3.5 h-3.5 text-red-400" />
          <span>Abrir Puente Móvil / Simulador sin iniciar sesión</span>
        </button>
      </div>
    </div>
  );
}

function MapaView({ auth, flotaMeta = {}, focoMapa = null, onFocoConsumido, onNuevaAlerta }) {
  const contenedorMapa = useRef(null);
  const referenciaMapa = useRef(null);
  const vehiculosRef = useRef({});
  const flotaMetaRef = useRef(flotaMeta);
  const [vehiculosUI, setVehiculosUI] = useState({});
  const [filtrosVisibles, setFiltrosVisibles] = useState({});
  const [alertasEnVivo, setAlertasEnVivo] = useState([]);
  const [vehiculoSeleccionadoModal, setVehiculoSeleccionadoModal] = useState(null);
  const [capaActiva, setCapaActiva] = useState('oscuro');
  const [panelAbierto, setPanelAbierto] = useState(true);

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const montadoRef = useRef(true);
  const centradoInicialHechoRef = useRef(false);

  const colores = ['#06b6d4', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#ef4444'];

  useEffect(() => {
    flotaMetaRef.current = flotaMeta;
    // Actualizar colores y alias en caliente si el admin los editó
    Object.values(vehiculosRef.current).forEach((v) => {
      const m = flotaMeta[v.id];
      if (m?.color && m.color !== v.color) {
        v.color = m.color;
        if (v.iconoContenedor) {
          v.iconoContenedor.style.border = `2.5px solid ${m.color}`;
          v.iconoContenedor.style.boxShadow = `0 0 12px ${m.color}88, 0 2px 6px rgba(0,0,0,0.8)`;
        }
        try {
          if (referenciaMapa.current?.getLayer(`capa-linea-${v.id}`)) {
            referenciaMapa.current.setPaintProperty(`capa-linea-${v.id}`, 'line-color', m.color);
          }
          if (referenciaMapa.current?.getLayer(`capa-puntos-${v.id}`)) {
            referenciaMapa.current.setPaintProperty(`capa-puntos-${v.id}`, 'circle-color', m.color);
          }
        } catch {}
      }
    });
    setVehiculosUI({ ...vehiculosRef.current });
  }, [flotaMeta]);

  useEffect(() => {
    if (focoMapa && referenciaMapa.current && !isNaN(focoMapa.lo) && !isNaN(focoMapa.la)) {
      try {
        referenciaMapa.current.flyTo({ center: [focoMapa.lo, focoMapa.la], zoom: 16 });
      } catch {}
      if (onFocoConsumido) onFocoConsumido();
    }
  }, [focoMapa]);

  useEffect(() => {
    montadoRef.current = true;
    if (!contenedorMapa.current) return;

    const mapa = new maplibregl.Map({
      container: contenedorMapa.current,
      style: ESTILO_MAPA_TACTICO,
      center: [-66.16, -17.39],
      zoom: 13
    });

    referenciaMapa.current = mapa;
    mapa.addControl(new maplibregl.NavigationControl({ showCompass: true, showZoom: true }), 'top-right');

    mapa.on('load', () => {
      mapa.resize();
      setTimeout(() => mapa.resize(), 250);
      Object.values(vehiculosRef.current).forEach((v) => asegurarCapasEnMapa(v));
      cargarHistorialDeHoy();
      iniciarConexionServidor();
    });

    const manejarResize = () => mapa.resize();
    window.addEventListener('resize', manejarResize);

    const intervaloChequeo = setInterval(() => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        cargarHistorialDeHoy();
      }
      setVehiculosUI({ ...vehiculosRef.current });
    }, 3000);

    return () => {
      montadoRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try { wsRef.current.close(); } catch {}
      }
      clearInterval(intervaloChequeo);
      window.removeEventListener('resize', manejarResize);
      mapa.remove();
    };
  }, []);

  useEffect(() => {
    if (!referenciaMapa.current || !referenciaMapa.current.isStyleLoaded()) return;

    Object.keys(filtrosVisibles).forEach((id) => {
      const isVisible = filtrosVisibles[id] ? 'visible' : 'none';
      if (referenciaMapa.current.getLayer(`capa-linea-${id}`)) {
        referenciaMapa.current.setLayoutProperty(`capa-linea-${id}`, 'visibility', isVisible);
      }
      if (referenciaMapa.current.getLayer(`capa-puntos-${id}`)) {
        referenciaMapa.current.setLayoutProperty(`capa-puntos-${id}`, 'visibility', isVisible);
      }
      const v = vehiculosRef.current[id];
      if (v && v.marker) {
        v.marker.getElement().style.display = isVisible === 'none' ? 'none' : 'flex';
      }
    });
  }, [filtrosVisibles, vehiculosUI]);

  const alternarFiltro = (id) => {
    setFiltrosVisibles((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const mostrarTodos = () => {
    const nuevosFiltros = {};
    Object.keys(vehiculosUI).forEach((id) => { nuevosFiltros[id] = true; });
    setFiltrosVisibles(nuevosFiltros);
  };

  const formatearNumero = (valor, decimales = 1, def = '0') => {
    if (valor === undefined || valor === null || isNaN(Number(valor))) return def;
    return Number(valor).toFixed(decimales);
  };

  const calcularDistanciaMetros = (c1, c2) => {
    if (!c1 || !c2) return 0;
    const [lon1, lat1] = c1;
    const [lon2, lat2] = c2;
    const R = 6371000;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const esPuntoFallback = (coord) => {
    return calcularDistanciaMetros(coord, [-66.157, -17.3935]) < 35;
  };

  const asegurarCapasEnMapa = (vehiculo) => {
    const mapa = referenciaMapa.current;
    if (!mapa) return false;
    const { id: dispositivo_id, sourceId, color, features } = vehiculo;
    const capaLineaId = `capa-linea-${dispositivo_id}`;
    const capaPuntosId = `capa-puntos-${dispositivo_id}`;

    try {
      if (!mapa.getSource(sourceId)) {
        mapa.addSource(sourceId, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features }
        });
      }

      if (!mapa.getLayer(capaLineaId)) {
        mapa.addLayer({
          id: capaLineaId,
          type: 'line',
          source: sourceId,
          filter: ['!=', '$type', 'Point'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': color,
            'line-width': 3.5,
            'line-dasharray': [2.5, 1.8],
            'line-opacity': 0.9
          }
        });
      }

      if (!mapa.getLayer(capaPuntosId)) {
        mapa.addLayer({
          id: capaPuntosId,
          type: 'circle',
          source: sourceId,
          filter: ['==', '$type', 'Point'],
          paint: {
            'circle-radius': 5,
            'circle-color': color,
            'circle-opacity': 0.9,
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#ffffff'
          }
        });

        mapa.on('click', capaPuntosId, (e) => {
          const props = e.features[0].properties;
          const coord = e.features[0].geometry.coordinates.slice();

          const detalle = document.createElement('div');
          const lineas = [
            `${props.dispositivo_id} · ${props.hora}`,
            `Velocidad ${props.velocidad} km/h · rumbo ${props.rumbo}°`,
            `Altitud ${props.altitud} m · temperatura ${props.temperatura} °C`,
            `Vibración ${props.vibracion} G · batería ${props.bateria}%`,
            `Pitch/Roll ${props.pitch}° / ${props.roll}°`
          ];
          for (const linea of lineas) {
            const fila = document.createElement('div');
            fila.textContent = linea;
            detalle.append(fila);
          }
          new maplibregl.Popup({ className: 'dark-hud-popup' })
            .setLngLat(coord)
            .setDOMContent(detalle)
            .addTo(mapa);
        });

        mapa.on('mouseenter', capaPuntosId, () => {
          mapa.getCanvas().style.cursor = 'pointer';
        });
        mapa.on('mouseleave', capaPuntosId, () => {
          mapa.getCanvas().style.cursor = '';
        });
      }
      return true;
    } catch {
      return false;
    }
  };

  const registrarOActualizarVehiculo = (datos) => {
    const {
      dispositivo_id,
      lo,
      la,
      temperatura,
      vibracion,
      voltaje,
      velocidad,
      altitud,
      rumbo,
      bateria,
      pitch,
      roll,
      timestamp
    } = datos;

    const numLon = parseFloat(lo);
    const numLat = parseFloat(la);
    if (isNaN(numLon) || isNaN(numLat)) return;

    const nuevaCoordenada = [numLon, numLat];
    const tiempoMs = timestamp ? new Date(timestamp).getTime() : Date.now();
    const horaLegible = timestamp ? new Date(timestamp).toLocaleTimeString() : new Date().toLocaleTimeString();

    let vehiculo = vehiculosRef.current[dispositivo_id];
    const sensoresExtraEntrante = datos.sensores_extra || datos.se || null;

    const puntoPropiedades = {
      dispositivo_id,
      hora: horaLegible,
      temperatura: formatearNumero(temperatura, 1, '25.0'),
      vibracion: formatearNumero(vibracion, 2, '0.00'),
      velocidad: formatearNumero(velocidad, 1, '0.0'),
      altitud: formatearNumero(altitud, 1, '0.0'),
      rumbo: formatearNumero(rumbo, 0, '0'),
      bateria: formatearNumero(bateria, 0, '100'),
      voltaje: formatearNumero(voltaje, 2, '3.70'),
      pitch: formatearNumero(pitch, 1, '0.0'),
      roll: formatearNumero(roll, 1, '0.0'),
      aceleracion_x: formatearNumero(datos.aceleracion_x ?? datos.ax, 2, '0.00'),
      aceleracion_y: formatearNumero(datos.aceleracion_y ?? datos.ay, 2, '0.00'),
      aceleracion_z: formatearNumero(datos.aceleracion_z ?? datos.az, 2, '1.00'),
      sensores_extra: sensoresExtraEntrante
        ? { ...(vehiculo?.sensores_extra || {}), ...sensoresExtraEntrante }
        : vehiculo?.sensores_extra || null
    };

    if (!vehiculo) {
      const metaVeh = flotaMetaRef.current[dispositivo_id];
      const color = metaVeh?.color || colores[Object.keys(vehiculosRef.current).length % colores.length];
      const sourceId = `ruta-${dispositivo_id}`;
      const esFallbackInicial = esPuntoFallback(nuevaCoordenada);
      const segmentosIniciales = [[nuevaCoordenada, nuevaCoordenada]];

      const featuresIniciales = [
        {
          type: 'Feature',
          geometry: { type: 'MultiLineString', coordinates: segmentosIniciales },
          properties: {}
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: nuevaCoordenada },
          properties: puntoPropiedades
        }
      ];

      const elementoMarcador = document.createElement('div');
      elementoMarcador.style.display = 'flex';
      elementoMarcador.style.flexDirection = 'column';
      elementoMarcador.style.alignItems = 'center';
      elementoMarcador.style.cursor = 'pointer';

      const iconoContenedor = document.createElement('div');
      iconoContenedor.style.width = '32px';
      iconoContenedor.style.height = '32px';
      iconoContenedor.style.borderRadius = '50%';
      iconoContenedor.style.backgroundColor = '#111114';
      iconoContenedor.style.border = `2.5px solid ${color}`;
      iconoContenedor.style.boxShadow = `0 0 12px ${color}66, 0 2px 6px rgba(0,0,0,0.8)`;
      iconoContenedor.style.display = 'flex';
      iconoContenedor.style.alignItems = 'center';
      iconoContenedor.style.justifyContent = 'center';
      iconoContenedor.style.padding = '4px';
      iconoContenedor.style.transition = 'transform 0.3s ease';

      const imgCamion = document.createElement('img');
      imgCamion.src = `${getSubpath()}/camion.svg`;
      imgCamion.style.width = '18px';
      imgCamion.style.height = '18px';
      imgCamion.style.objectFit = 'contain';
      imgCamion.style.filter = 'invert(1)';
      iconoContenedor.appendChild(imgCamion);

      const etiquetaBadge = document.createElement('div');
      etiquetaBadge.innerText = metaVeh?.alias || dispositivo_id;
      etiquetaBadge.style.fontSize = '10px';
      etiquetaBadge.style.fontWeight = '600';
      etiquetaBadge.style.color = '#f4f4f5';
      etiquetaBadge.style.backgroundColor = '#09090be6';
      etiquetaBadge.style.border = `1px solid ${color}99`;
      etiquetaBadge.style.borderRadius = '5px';
      etiquetaBadge.style.padding = '1px 6px';
      etiquetaBadge.style.marginTop = '3px';
      etiquetaBadge.style.whiteSpace = 'nowrap';

      elementoMarcador.appendChild(iconoContenedor);
      elementoMarcador.appendChild(etiquetaBadge);

      elementoMarcador.onclick = (e) => {
        e.stopPropagation();
        if (vehiculosRef.current[dispositivo_id]) {
          setVehiculoSeleccionadoModal({ ...vehiculosRef.current[dispositivo_id] });
        }
      };

      let marker = null;
      if (referenciaMapa.current) {
        try {
          marker = new maplibregl.Marker({ element: elementoMarcador })
            .setLngLat(nuevaCoordenada)
            .addTo(referenciaMapa.current);
        } catch {}
      }

      vehiculo = {
        id: dispositivo_id,
        color,
        marker,
        iconoContenedor,
        coords: [nuevaCoordenada],
        segmentos: segmentosIniciales,
        esSoloFallback: esFallbackInicial,
        features: featuresIniciales,
        sourceId,
        ultimoTimestamp: tiempoMs,
        ...puntoPropiedades
      };
      vehiculosRef.current[dispositivo_id] = vehiculo;
      asegurarCapasEnMapa(vehiculo);

      setFiltrosVisibles((prev) => ({ ...prev, [dispositivo_id]: true }));

      if (Object.keys(vehiculosRef.current).length === 1 && referenciaMapa.current) {
        try {
          referenciaMapa.current.flyTo({ center: nuevaCoordenada, zoom: 15 });
        } catch {}
      }
    } else {
      if (vehiculo.marker) {
        try {
          vehiculo.marker.setLngLat(nuevaCoordenada);
        } catch {}
      }

      const esNuevoFallback = esPuntoFallback(nuevaCoordenada);

      if (vehiculo.esSoloFallback && !esNuevoFallback) {
        vehiculo.esSoloFallback = false;
        vehiculo.coords = [nuevaCoordenada];
        vehiculo.segmentos = [[nuevaCoordenada, nuevaCoordenada]];
        vehiculo.features = [
          {
            type: 'Feature',
            geometry: { type: 'MultiLineString', coordinates: vehiculo.segmentos },
            properties: {}
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: nuevaCoordenada },
            properties: puntoPropiedades
          }
        ];
      } else {
        const ultimaCoord = vehiculo.coords?.length ? vehiculo.coords[vehiculo.coords.length - 1] : nuevaCoordenada;
        const distSalto = calcularDistanciaMetros(ultimaCoord, nuevaCoordenada);
        const velNum = parseFloat(puntoPropiedades.velocidad || 0);
        const estaEnReposo = distSalto < 10.0 && velNum < 2.0;

        if (estaEnReposo) {
          puntoPropiedades.velocidad = '0.0';
        }

        if (!vehiculo.coords) vehiculo.coords = [];
        if (!vehiculo.segmentos) vehiculo.segmentos = [[nuevaCoordenada, nuevaCoordenada]];

        if (!estaEnReposo) {
          vehiculo.coords.push(nuevaCoordenada);
          if (distSalto > 250) {
            vehiculo.segmentos.push([nuevaCoordenada, nuevaCoordenada]);
          } else {
            const ultimoSeg = vehiculo.segmentos[vehiculo.segmentos.length - 1];
            if (ultimoSeg) ultimoSeg.push(nuevaCoordenada);
            else vehiculo.segmentos.push([nuevaCoordenada, nuevaCoordenada]);
          }
          vehiculo.features[0].geometry = {
            type: 'MultiLineString',
            coordinates: vehiculo.segmentos
          };
        }

        if (vehiculo.features.length > 1) {
          vehiculo.features[vehiculo.features.length - 1] = {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: nuevaCoordenada },
            properties: puntoPropiedades
          };
        } else {
          vehiculo.features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: nuevaCoordenada },
            properties: puntoPropiedades
          });
        }
      }

      if (referenciaMapa.current && asegurarCapasEnMapa(vehiculo)) {
        const fuenteDatos = referenciaMapa.current.getSource(vehiculo.sourceId);
        if (fuenteDatos) {
          fuenteDatos.setData({
            type: 'FeatureCollection',
            features: vehiculo.features
          });
        }
      }
      vehiculo.ultimoTimestamp = tiempoMs;
      Object.assign(vehiculo, puntoPropiedades);

      if (rumbo && Number(rumbo) > 0 && vehiculo.iconoContenedor) {
        vehiculo.iconoContenedor.style.transform = `rotate(${rumbo}deg)`;
      }
    }

    vehiculo.ultimaAct = horaLegible;
  };

  const cargarHistorialDeHoy = async () => {
    try {
      const res = await fetch(getApiUrl('/api/flota/hoy'), {
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      if (!res.ok) return;
      const datosHistorial = await res.json();

      if (Array.isArray(datosHistorial) && datosHistorial.length > 0) {
        datosHistorial.forEach((punto) => registrarOActualizarVehiculo(punto));

        const ultimo = datosHistorial[datosHistorial.length - 1];
        if (!centradoInicialHechoRef.current && referenciaMapa.current && ultimo?.lo !== undefined && ultimo?.la !== undefined) {
          centradoInicialHechoRef.current = true;
          try {
            referenciaMapa.current.panTo([parseFloat(ultimo.lo), parseFloat(ultimo.la)]);
          } catch {}
        }
        setVehiculosUI({ ...vehiculosRef.current });
      }
    } catch (e) {
      console.error('Error cargando historial', e);
    }
  };

  const iniciarConexionServidor = () => {
    if (!montadoRef.current) return;
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
    }

    try {
      const conexionWebsocket = new WebSocket(getWsUrl('/ws'));
      wsRef.current = conexionWebsocket;
      conexionWebsocket.onopen = () => conexionWebsocket.send(JSON.stringify({ tipo: 'autenticar', token: auth.token }));

      conexionWebsocket.onmessage = (evento) => {
        try {
          const datos = JSON.parse(evento.data);

          if (datos.alerta) {
            const nuevaAlerta = { id: Date.now() + Math.random(), ...datos };
            setAlertasEnVivo((prev) => [nuevaAlerta, ...prev.slice(0, 2)]);
            if (onNuevaAlerta) onNuevaAlerta();
            setTimeout(() => {
              setAlertasEnVivo((prev) => prev.filter((a) => a.id !== nuevaAlerta.id));
            }, 6000);
            return;
          }

          if (datos.dispositivo_id && datos.lo !== undefined && datos.la !== undefined) {
            registrarOActualizarVehiculo(datos);
            setVehiculosUI({ ...vehiculosRef.current });
            setVehiculoSeleccionadoModal((prev) =>
              prev && prev.id === datos.dispositivo_id ? { ...vehiculosRef.current[datos.dispositivo_id] } : prev
            );
          }
        } catch {}
      };

      conexionWebsocket.onclose = (evento) => {
        if (evento.code === 1008) return;
        if (montadoRef.current) {
          reconnectTimerRef.current = setTimeout(() => {
            if (montadoRef.current) iniciarConexionServidor();
          }, 3500);
        }
      };

      conexionWebsocket.onerror = () => {};
    } catch {
      if (montadoRef.current) {
        reconnectTimerRef.current = setTimeout(() => {
          if (montadoRef.current) iniciarConexionServidor();
        }, 4000);
      }
    }
  };

  const centrarEnVehiculo = (id) => {
    const vehiculo = vehiculosRef.current[id];
    if (vehiculo && vehiculo.coords?.length > 0 && referenciaMapa.current) {
      const ultimaCoord = vehiculo.coords[vehiculo.coords.length - 1];
      referenciaMapa.current.flyTo({ center: ultimaCoord, zoom: 16 });
    }
  };

  const limpiarTrazoVehiculo = (id) => {
    const v = vehiculosRef.current[id];
    if (!v || !v.coords?.length) return;
    const ultima = v.coords[v.coords.length - 1];

    v.coords = [ultima];
    v.segmentos = [[ultima, ultima]];
    v.features = [
      { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: v.segmentos }, properties: {} },
      { type: 'Feature', geometry: { type: 'Point', coordinates: ultima }, properties: { ...v } }
    ];

    const src = referenciaMapa.current?.getSource(v.sourceId);
    if (src) src.setData({ type: 'FeatureCollection', features: v.features });
    setVehiculosUI({ ...vehiculosRef.current });
  };

  const cambiarCapaMapa = (tipo) => {
    setCapaActiva(tipo);
    aplicarCapaMapa(referenciaMapa.current, tipo);
  };

  const ahora = Date.now();
  const listaVehiculos = Object.values(vehiculosUI);

  return (
    <div className="w-full h-full relative bg-zinc-950 overflow-hidden">
      <div
        ref={contenedorMapa}
        className="absolute inset-0 w-full h-full"
        style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0, zIndex: 0 }}
      />

      {/* Selector minimalista de capas */}
      <div className="absolute top-3 right-12 z-20 flex bg-[#111114]/90 backdrop-blur-md border border-zinc-800 rounded-lg p-0.5 shadow-xl">
        {[
          { id: 'oscuro', label: 'Táctico' },
          { id: 'satelital', label: 'Satélite' },
          { id: 'calles', label: 'Calles' }
        ].map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => cambiarCapaMapa(c.id)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
              capaActiva === c.id ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Alertas Toast en vivo */}
      {alertasEnVivo.length > 0 && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 flex flex-col gap-2 max-w-md w-full px-4 pointer-events-none">
          {alertasEnVivo.map((alerta) => (
            <div
              key={alerta.id}
              className="bg-[#180a0c]/95 border border-red-500/60 text-white px-3.5 py-2.5 rounded-xl shadow-2xl backdrop-blur-md flex items-center gap-3 pointer-events-auto"
            >
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <div className="flex-1 text-xs min-w-0">
                <div className="flex justify-between items-center gap-2">
                  <span className="font-semibold text-red-300">
                    {alerta.tipo === 'geocerca' ? 'Geocerca' : 'Exceso de Velocidad'}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">{alerta.dispositivo_id}</span>
                </div>
                <div className="text-zinc-200 mt-0.5 truncate">{alerta.mensaje}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Botón para reabrir panel si está colapsado */}
      {!panelAbierto && (
        <button
          type="button"
          onClick={() => setPanelAbierto(true)}
          className="absolute top-3 left-3 z-20 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#111114]/92 backdrop-blur-md border border-zinc-800 text-xs font-medium text-zinc-200 hover:text-white shadow-xl"
        >
          <span>Flota ({listaVehiculos.length})</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Panel flotante minimalista de Flota Activa */}
      {panelAbierto && (
        <div className="absolute top-3 left-3 w-80 max-w-[88vw] max-h-[calc(100%-24px)] flex flex-col bg-[#111114]/92 backdrop-blur-md border border-zinc-800/90 rounded-xl shadow-2xl z-20 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-zinc-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-white">Flota Activa</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400 tabular-nums">
                {listaVehiculos.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {listaVehiculos.length > 1 && (
                <button
                  type="button"
                  onClick={mostrarTodos}
                  className="text-[11px] text-zinc-400 hover:text-white transition-colors"
                >
                  Ver todos
                </button>
              )}
              <button
                type="button"
                onClick={() => setPanelAbierto(false)}
                className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-zinc-800 transition-colors"
                title="Ocultar panel"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-3 overflow-y-auto flex-1 space-y-2.5">
            {listaVehiculos.length === 0 ? (
              <div className="text-zinc-500 text-xs text-center py-8">Esperando telemetría de sensores...</div>
            ) : (
              listaVehiculos.map((vehiculo) => {
                const activo = vehiculo.ultimoTimestamp && ahora - vehiculo.ultimoTimestamp < 25000;
                const meta = flotaMeta[vehiculo.id];
                const extra = vehiculo.sensores_extra && typeof vehiculo.sensores_extra === 'object' ? vehiculo.sensores_extra : {};
                const distRaw = extra.distancia_cm !== undefined ? parseFloat(extra.distancia_cm) : null;
                const esCritico = distRaw !== null && !isNaN(distRaw) && distRaw > 0 && distRaw < 20;
                const esPrecaucion = distRaw !== null && !isNaN(distRaw) && distRaw >= 20 && distRaw <= 60;

                return (
                  <div
                    key={vehiculo.id}
                    className={`bg-zinc-950/90 border rounded-xl p-3 transition-colors ${
                      filtrosVisibles[vehiculo.id] ? 'border-zinc-800' : 'border-zinc-900 opacity-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <input
                        type="checkbox"
                        checked={!!filtrosVisibles[vehiculo.id]}
                        onChange={() => alternarFiltro(vehiculo.id)}
                        className="w-3.5 h-3.5 accent-red-500 cursor-pointer rounded"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: vehiculo.color }}
                      />
                      <button
                        type="button"
                        onClick={() => centrarEnVehiculo(vehiculo.id)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-semibold text-white truncate">
                          {meta?.alias || vehiculo.id}
                        </div>
                        {(meta?.alias || meta?.placa) && (
                          <div className="text-[10px] font-mono text-zinc-500 truncate">
                            {vehiculo.id}{meta?.placa ? ` · ${meta.placa}` : ''}
                          </div>
                        )}
                      </button>
                      <span
                        className={`text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                          activo
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            : 'bg-zinc-900 text-zinc-500 border-zinc-800'
                        }`}
                      >
                        {activo ? 'EN LÍNEA' : 'OFFLINE'}
                      </span>
                    </div>

                    {extra.firmware && (
                      <div className="text-[10px] font-mono text-zinc-500 mb-2 flex items-center justify-between px-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Cpu className="w-3 h-3 text-zinc-500" />
                          <span className="text-zinc-300">v{extra.firmware}</span>
                        </span>
                        {extra.wifi_ssid && (
                          <span className="inline-flex items-center gap-1 truncate max-w-[125px]">
                            <Wifi className="w-3 h-3 text-zinc-500" />
                            <span>{extra.wifi_ssid}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {filtrosVisibles[vehiculo.id] && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums text-[11px]">
                          <div className="bg-zinc-900/70 px-2 py-1.5 rounded-lg border border-zinc-800/70">
                            <span className="text-zinc-500 block font-sans text-[9px]">Velocidad</span>
                            <span className="text-sky-400 font-semibold">{vehiculo.velocidad || '0.0'}</span>
                            <span className="text-[9px] text-zinc-600 ml-0.5">km/h</span>
                          </div>
                          <div className="bg-zinc-900/70 px-2 py-1.5 rounded-lg border border-zinc-800/70">
                            <span className="text-zinc-500 block font-sans text-[9px]">Temp</span>
                            <span className="text-amber-400 font-semibold">{vehiculo.temperatura || '25.0'}</span>
                            <span className="text-[9px] text-zinc-600 ml-0.5">°C</span>
                          </div>
                          <div className="bg-zinc-900/70 px-2 py-1.5 rounded-lg border border-zinc-800/70">
                            <span className="text-zinc-500 block font-sans text-[9px]">Batería</span>
                            <span className="text-emerald-400 font-semibold">{vehiculo.bateria || '100'}</span>
                            <span className="text-[9px] text-zinc-600 ml-0.5">%</span>
                          </div>
                          <div className="bg-zinc-900/70 px-2 py-1.5 rounded-lg border border-zinc-800/70">
                            <span className="text-zinc-500 block font-sans text-[9px]">Altitud</span>
                            <span className="text-zinc-200 font-medium">{vehiculo.altitud || '0.0'}</span>
                            <span className="text-[9px] text-zinc-600 ml-0.5">m</span>
                          </div>
                          <div className="bg-zinc-900/70 px-2 py-1.5 rounded-lg border border-zinc-800/70">
                            <span className="text-zinc-500 block font-sans text-[9px]">Vibración</span>
                            <span className="text-zinc-200 font-medium">{vehiculo.vibracion || '0.00'}</span>
                            <span className="text-[9px] text-zinc-600 ml-0.5">G</span>
                          </div>
                          <div className="bg-zinc-900/70 px-2 py-1.5 rounded-lg border border-zinc-800/70">
                            <span className="text-zinc-500 block font-sans text-[9px]">Rumbo</span>
                            <span className="text-zinc-200 font-medium">{vehiculo.rumbo || '0'}°</span>
                          </div>
                        </div>

                        {distRaw !== null && !isNaN(distRaw) && (
                          <div
                            className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono flex items-center justify-between border ${
                              esCritico
                                ? 'bg-red-950/70 text-red-300 border-red-600/80'
                                : esPrecaucion
                                ? 'bg-amber-950/60 text-amber-300 border-amber-600/70'
                                : 'bg-zinc-900/70 text-zinc-300 border-zinc-800/80'
                            }`}
                          >
                            <span className="flex items-center gap-1.5 font-semibold">
                              <Radar className={`w-3 h-3 ${esCritico ? 'text-red-400' : esPrecaucion ? 'text-amber-400' : 'text-emerald-400'}`} />
                              <span>{esCritico ? 'OBSTÁCULO' : esPrecaucion ? 'PROXIMIDAD' : 'RADAR ECO'}</span>
                            </span>
                            <span className={`font-semibold tabular-nums ${esCritico ? 'text-red-300' : esPrecaucion ? 'text-amber-300' : 'text-emerald-400'}`}>
                              {distRaw > 0 ? `${distRaw.toFixed(0)} cm` : 'LIBRE'}
                            </span>
                          </div>
                        )}

                        <div className="flex justify-between items-center text-[10px] font-mono text-zinc-500 px-0.5 tabular-nums">
                          <span>P {vehiculo.pitch || '0.0'}° / R {vehiculo.roll || '0.0'}°</span>
                          <span>{vehiculo.ultimaAct}</span>
                        </div>

                        <div className="flex items-center gap-1.5 pt-1.5 border-t border-zinc-900">
                          <button
                            type="button"
                            onClick={() => setVehiculoSeleccionadoModal(vehiculo)}
                            className="flex-1 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 hover:text-white border border-zinc-800 rounded-lg py-1.5 px-2.5 text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <SlidersHorizontal className="w-3 h-3 text-red-400" />
                            <span>Sensores y Control</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => centrarEnVehiculo(vehiculo.id)}
                            className="p-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded-lg border border-zinc-800 transition-colors"
                            title="Centrar en el mapa"
                          >
                            <Crosshair className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => limpiarTrazoVehiculo(vehiculo.id)}
                            className="p-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-amber-400 rounded-lg border border-zinc-800 transition-colors"
                            title="Limpiar trazo de ruta"
                          >
                            <Eraser className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {vehiculoSeleccionadoModal && (
        <DetalleVehiculoModal
          vehiculo={vehiculoSeleccionadoModal}
          alCerrar={() => setVehiculoSeleccionadoModal(null)}
          auth={auth}
        />
      )}
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState(() => {
    try {
      const guardado = localStorage.getItem('TRACEMIN_AUTH');
      const sesion = guardado ? JSON.parse(guardado) : null;
      if (sesion && sesion.expira_en > Date.now()) return sesion;
      localStorage.removeItem('TRACEMIN_AUTH');
      return null;
    } catch {
      return null;
    }
  });

  const [modo, setModo] = useState(() => {
    try {
      if (typeof window !== 'undefined' && window.location.pathname.endsWith('/simulador')) {
        return 'simulador';
      }
      const guardado = localStorage.getItem('TRACEMIN_MODO');
      if (!guardado || guardado === 'menu') return 'mapa';
      return guardado;
    } catch {
      return 'mapa';
    }
  });

  const [modalConfigAbierto, setModalConfigAbierto] = useState(false);
  const [noLeidas, setNoLeidas] = useState(0);
  const [flotaMeta, setFlotaMeta] = useState({});
  const [focoMapa, setFocoMapa] = useState(null);

  const cambiarModo = (nuevoModo) => {
    setModo(nuevoModo);
    try {
      localStorage.setItem('TRACEMIN_MODO', nuevoModo);
    } catch {}
  };

  const cargarMetaYAlertas = async (token) => {
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [resMeta, resAl] = await Promise.all([
        fetch(getApiUrl('/api/flota/meta'), { headers }),
        fetch(getApiUrl('/api/alertas?solo_no_leidas=1&limite=1'), { headers })
      ]);
      if (resMeta.ok) setFlotaMeta(await resMeta.json());
      if (resMeta.status === 401 || resAl.status === 401) {
        handleLogout();
        return;
      }
      if (resAl.ok) {
        const d = await resAl.json();
        setNoLeidas(Number(d.no_leidas || 0));
      }
    } catch {}
  };

  useEffect(() => {
    if (auth?.token) {
      cargarMetaYAlertas(auth.token);
    }
  }, [auth?.token]);

  const handleLogin = (datosAuth) => {
    setAuth(datosAuth);
    try {
      localStorage.setItem('TRACEMIN_AUTH', JSON.stringify(datosAuth));
    } catch {}
    if (modo === 'menu') cambiarModo('mapa');
  };

  const handleLogout = () => {
    setAuth(null);
    setNoLeidas(0);
    setFlotaMeta({});
    try {
      localStorage.removeItem('TRACEMIN_AUTH');
      localStorage.setItem('TRACEMIN_MODO', 'mapa');
    } catch {}
    setModo('mapa');
  };

  useEffect(() => {
    if (!auth) return;
    const expirar = setTimeout(handleLogout, Math.max(0, auth.expira_en - Date.now()));
    return () => clearTimeout(expirar);
  }, [auth]);

  // Acceso directo al Simulador Móvil sin requerir sesión (ideal para el celular en ruta)
  if (!auth && modo === 'simulador') {
    return (
      <div className="relative w-full h-screen overflow-y-auto bg-zinc-950">
        <div className="fixed top-3 left-3 right-3 z-30 flex items-center justify-between pointer-events-none">
          <button
            type="button"
            onClick={() => cambiarModo('mapa')}
            className="pointer-events-auto flex items-center gap-1.5 bg-[#111114]/90 backdrop-blur border border-zinc-800 text-zinc-200 hover:text-white px-3 py-1.5 rounded-lg text-xs font-medium"
          >
            <LogIn className="w-3.5 h-3.5 text-red-400" />
            <span>Iniciar sesión</span>
          </button>
          <button
            type="button"
            onClick={() => setModalConfigAbierto(true)}
            className="pointer-events-auto flex items-center gap-1.5 bg-[#111114]/90 backdrop-blur border border-zinc-800 text-zinc-300 hover:text-white px-3 py-1.5 rounded-lg text-xs font-medium"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Servidor</span>
          </button>
        </div>
        <Simulador />
        <ConfigModal
          abierto={modalConfigAbierto}
          alCerrar={() => setModalConfigAbierto(false)}
          alGuardar={() => {}}
        />
      </div>
    );
  }

  if (!auth) {
    return (
      <>
        <Login
          onLogin={handleLogin}
          alIrSimulador={() => cambiarModo('simulador')}
          alAbrirConfig={() => setModalConfigAbierto(true)}
        />
        <ConfigModal
          abierto={modalConfigAbierto}
          alCerrar={() => setModalConfigAbierto(false)}
          alGuardar={() => {}}
        />
      </>
    );
  }

  const vistaActual = (() => {
    if (modo === 'dashboard') return <Dashboard auth={auth} />;
    if (modo === 'historial') return <Historial auth={auth} />;
    if (modo === 'geocercas') return <Geocercas auth={auth} />;
    if (modo === 'alertas') {
      return (
        <AlertasPanel
          auth={auth}
          onCambioNoLeidas={setNoLeidas}
          onVerEnMapa={(coord) => {
            setFocoMapa(coord);
            cambiarModo('mapa');
          }}
        />
      );
    }
    if (modo === 'admin' && auth.rol === 'admin') {
      return (
        <FlotaUsuarios
          auth={auth}
          onMetaActualizada={() => cargarMetaYAlertas(auth.token)}
        />
      );
    }
    if (modo === 'ota' && auth.rol === 'admin') {
      return <OtaManager auth={auth} />;
    }
    if (modo === 'simulador') {
      return (
        <div className="w-full h-full overflow-y-auto bg-zinc-950">
          <Simulador />
        </div>
      );
    }
    return (
      <MapaView
        auth={auth}
        flotaMeta={flotaMeta}
        focoMapa={focoMapa}
        onFocoConsumido={() => setFocoMapa(null)}
        onNuevaAlerta={() => setNoLeidas((n) => n + 1)}
      />
    );
  })();

  return (
    <>
      <AppShell
        auth={auth}
        modo={modo}
        cambiarModo={cambiarModo}
        noLeidas={noLeidas}
        onAbrirConfig={() => setModalConfigAbierto(true)}
        onLogout={handleLogout}
      >
        <Suspense fallback={<p role="status" className="p-4">Cargando vista…</p>}>{vistaActual}</Suspense>
      </AppShell>

      <ConfigModal
        abierto={modalConfigAbierto}
        alCerrar={() => setModalConfigAbierto(false)}
        alGuardar={() => {}}
      />
    </>
  );
}
