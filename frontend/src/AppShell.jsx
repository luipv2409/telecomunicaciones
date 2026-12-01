import { useState } from 'react';
import {
  Map,
  BarChart3,
  History,
  Bell,
  Pentagon,
  Users,
  Cpu,
  Smartphone,
  Settings,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Download,
  Radio
} from 'lucide-react';

const TITULOS_VISTA = {
  mapa: { titulo: 'Monitor en Vivo', subtitulo: 'Seguimiento satelital y telemetría en tiempo real' },
  dashboard: { titulo: 'Dashboard Analítico', subtitulo: 'Indicadores operativos y salud del hardware' },
  historial: { titulo: 'Historial de Rutas', subtitulo: 'Reproducción de recorridos y perfil de velocidad' },
  alertas: { titulo: 'Centro de Alertas', subtitulo: 'Bitácora de eventos, geocercas y excesos de velocidad' },
  geocercas: { titulo: 'Geocercas', subtitulo: 'Perímetros virtuales y zonas monitoreadas' },
  admin: { titulo: 'Flota y Usuarios', subtitulo: 'Gestión de vehículos, roles y permisos de acceso' },
  ota: { titulo: 'Actualización OTA', subtitulo: 'Despliegue remoto de firmware para dispositivos ESP32' },
  simulador: { titulo: 'Puente / Simulador', subtitulo: 'Captura de sensores móviles y rutas virtuales' }
};

export default function AppShell({
  auth,
  modo,
  cambiarModo,
  noLeidas = 0,
  onAbrirConfig,
  onLogout,
  children
}) {
  const [colapsado, setColapsado] = useState(false);
  const [menuMovilAbierto, setMenuMovilAbierto] = useState(false);

  const esAdmin = auth?.rol === 'admin';
  const metaVista = TITULOS_VISTA[modo] || { titulo: 'TRACE-MIN', subtitulo: '' };

  const navPrincipal = [
    { id: 'mapa', label: 'Monitor en Vivo', icon: Map },
    { id: 'dashboard', label: 'Analítica', icon: BarChart3 },
    { id: 'historial', label: 'Historial', icon: History },
    { id: 'alertas', label: 'Alertas', icon: Bell, badge: noLeidas },
    { id: 'geocercas', label: 'Geocercas', icon: Pentagon }
  ];

  const navAdmin = esAdmin
    ? [
        { id: 'admin', label: 'Flota y Usuarios', icon: Users },
        { id: 'ota', label: 'Firmware OTA', icon: Cpu }
      ]
    : [];

  const navHerramientas = [
    { id: 'simulador', label: 'Puente / Simulador', icon: Smartphone }
  ];

  const seleccionar = (id) => {
    cambiarModo(id);
    setMenuMovilAbierto(false);
  };

  const renderGrupo = (titulo, items) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-0.5">
        {!colapsado && (
          <div className="px-3 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
            {titulo}
          </div>
        )}
        {items.map((item) => {
          const Icon = item.icon;
          const activo = modo === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => seleccionar(item.id)}
              title={colapsado ? item.label : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors relative ${
                activo
                  ? 'bg-zinc-800/90 text-white'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
              } ${colapsado ? 'justify-center px-0' : ''}`}
            >
              {activo && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-red-500" />
              )}
              <Icon className={`w-4 h-4 shrink-0 ${activo ? 'text-red-400' : 'text-zinc-500'}`} strokeWidth={1.8} />
              {!colapsado && <span className="truncate flex-1 text-left">{item.label}</span>}
              {!colapsado && item.badge > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-full bg-red-500/20 text-red-400 border border-red-500/30 tabular-nums">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
              {colapsado && item.badge > 0 && (
                <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-red-500" />
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const contenidoSidebar = (
    <div className="flex flex-col h-full bg-[#0b0b0e] border-r border-zinc-800/80 select-none">
      {/* Cabecera de marca */}
      <div className={`h-14 flex items-center border-b border-zinc-800/80 px-3 ${colapsado ? 'justify-center' : 'justify-between'}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
            <Radio className="w-4 h-4 text-red-500" strokeWidth={2.2} />
          </div>
          {!colapsado && (
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-white leading-none">TRACE-MIN</div>
              <div className="text-[10px] font-mono text-zinc-500 tracking-wider mt-0.5">FLEET TELEMETRY</div>
            </div>
          )}
        </div>
        {!colapsado && (
          <button
            type="button"
            onClick={() => setColapsado(true)}
            className="hidden lg:flex p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition-colors"
            title="Contraer barra lateral"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Navegación */}
      <nav className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {renderGrupo('Operación', navPrincipal)}
        {renderGrupo('Administración', navAdmin)}
        {renderGrupo('Dispositivos', navHerramientas)}
      </nav>

      {/* Pie del sidebar */}
      <div className="border-t border-zinc-800/80 p-2 space-y-1">
        {colapsado && (
          <button
            type="button"
            onClick={() => setColapsado(false)}
            className="hidden lg:flex w-full justify-center p-2 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition-colors"
            title="Expandir barra lateral"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        <a
          href="/tracemin.apk"
          download="tracemin.apk"
          title="Descargar App Android (.APK)"
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-emerald-400 hover:bg-zinc-900 transition-colors ${
            colapsado ? 'justify-center px-0' : ''
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          {!colapsado && <span className="truncate">App Android (.APK)</span>}
        </a>

        <button
          type="button"
          onClick={onAbrirConfig}
          title="Configuración de Servidor"
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors ${
            colapsado ? 'justify-center px-0' : ''
          }`}
        >
          <Settings className="w-3.5 h-3.5 shrink-0" />
          {!colapsado && <span className="truncate">Servidor</span>}
        </button>

        {auth && (
          <div className={`pt-2 mt-1 border-t border-zinc-800/80 flex items-center gap-2 ${colapsado ? 'flex-col' : 'px-2 py-1 justify-between'}`}>
            {!colapsado && (
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-200 truncate">{auth.username}</div>
                <div className="text-[10px] font-mono uppercase text-zinc-500">{auth.rol}</div>
              </div>
            )}
            <button
              type="button"
              onClick={onLogout}
              title="Cerrar sesión"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-900 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="w-full h-screen flex bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Sidebar Desktop */}
      <aside className={`hidden lg:block shrink-0 transition-all duration-200 ${colapsado ? 'w-16' : 'w-60'}`}>
        {contenidoSidebar}
      </aside>

      {/* Sidebar Drawer Móvil */}
      {menuMovilAbierto && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs" onClick={() => setMenuMovilAbierto(false)} />
          <div className="relative w-64 max-w-[82vw] h-full z-10">
            <button
              type="button"
              onClick={() => setMenuMovilAbierto(false)}
              className="absolute top-3.5 right-3 z-20 p-1.5 rounded-lg text-zinc-400 hover:text-white bg-zinc-900 border border-zinc-800"
            >
              <X className="w-4 h-4" />
            </button>
            {contenidoSidebar}
          </div>
        </div>
      )}

      {/* Área Principal */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Topbar minimalista */}
        <header className="h-12 shrink-0 bg-[#0b0b0e]/95 border-b border-zinc-800/80 px-3 sm:px-5 flex items-center justify-between gap-3 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMenuMovilAbierto(true)}
              className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900"
              aria-label="Abrir menú"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0 flex items-baseline gap-2.5">
              <h1 className="text-sm font-semibold text-white truncate">{metaVista.titulo}</h1>
              <span className="hidden md:inline text-xs text-zinc-500 truncate">{metaVista.subtitulo}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span>En vivo</span>
            </div>

            <button
              type="button"
              onClick={() => cambiarModo('alertas')}
              className={`relative p-2 rounded-lg border transition-colors ${
                modo === 'alertas'
                  ? 'bg-zinc-800 border-zinc-700 text-white'
                  : 'bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
              }`}
              title="Centro de Alertas"
            >
              <Bell className="w-3.5 h-3.5" />
              {noLeidas > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-mono font-bold flex items-center justify-center tabular-nums">
                  {noLeidas > 9 ? '9+' : noLeidas}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Contenido de la vista activa */}
        <main className="flex-1 min-h-0 relative overflow-hidden">
          {children}
        </main>
      </div>
    </div>
  );
}
