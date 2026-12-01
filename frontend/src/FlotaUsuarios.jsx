import { useState, useEffect } from 'react';
import {
  Truck,
  Users,
  Plus,
  Pencil,
  Trash2,
  X,
  Check,
  Shield,
  User,
  Cpu,
  Wifi
} from 'lucide-react';
import { getApiUrl } from './config';

const COLORES_FLOTA = [
  '#06b6d4',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#ef4444'
];

export default function FlotaUsuarios({ auth, onMetaActualizada }) {
  const [tab, setTab] = useState('vehiculos'); // 'vehiculos' | 'usuarios'
  const [vehiculos, setVehiculos] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [feedback, setFeedback] = useState(null);

  // Modal Vehículo
  const [modalVeh, setModalVeh] = useState(null); // null | { nuevo?: bool, ... }
  const [guardandoVeh, setGuardandoVeh] = useState(false);

  // Modal Usuario
  const [modalUsr, setModalUsr] = useState(null); // null | { nuevo?: bool, ... }
  const [guardandoUsr, setGuardandoUsr] = useState(false);

  const cargarTodo = async () => {
    try {
      const headers = { Authorization: `Bearer ${auth.token}` };
      const [resV, resU] = await Promise.all([
        fetch(getApiUrl('/api/admin/vehiculos'), { headers }),
        fetch(getApiUrl('/api/admin/usuarios'), { headers })
      ]);
      if (resV.ok) {
        const dv = await resV.json();
        setVehiculos(Array.isArray(dv.vehiculos) ? dv.vehiculos : []);
      }
      if (resU.ok) {
        const du = await resU.json();
        setUsuarios(Array.isArray(du.usuarios) ? du.usuarios : []);
      }
    } catch (err) {
      console.error('Error cargando administración:', err);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarTodo();
  }, [auth.token]);

  const notificar = (ok, texto) => {
    setFeedback({ ok, texto });
    setTimeout(() => setFeedback(null), 5000);
  };

  // --- Guardar Vehículo ---
  const abrirEditarVehiculo = (v) => {
    setModalVeh({
      nuevo: false,
      dispositivo_id: v.dispositivo_id,
      alias: v.alias || '',
      placa: v.placa || '',
      tipo: v.tipo || 'Camión Blindado',
      color: v.color || '#06b6d4',
      limite_velocidad: v.limite_velocidad || 80,
      notas: v.notas || '',
      usuario_ids: (v.usuarios || []).map((u) => u.id)
    });
  };

  const abrirNuevoVehiculo = () => {
    setModalVeh({
      nuevo: true,
      dispositivo_id: '',
      alias: '',
      placa: '',
      tipo: 'Camión Blindado',
      color: '#06b6d4',
      limite_velocidad: 80,
      notas: '',
      usuario_ids: []
    });
  };

  const guardarVehiculo = async (e) => {
    e.preventDefault();
    const id = modalVeh.dispositivo_id.trim();
    if (!id) {
      notificar(false, 'Ingresa el ID exacto del dispositivo ESP32 (ej. Camion-1).');
      return;
    }
    setGuardandoVeh(true);
    try {
      const res = await fetch(getApiUrl(`/api/admin/vehiculos/${encodeURIComponent(id)}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`
        },
        body: JSON.stringify({
          alias: modalVeh.alias,
          placa: modalVeh.placa,
          tipo: modalVeh.tipo,
          color: modalVeh.color,
          limite_velocidad: Number(modalVeh.limite_velocidad || 80),
          notas: modalVeh.notas,
          usuario_ids: modalVeh.usuario_ids
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error guardando vehículo');
      setModalVeh(null);
      notificar(true, `Vehículo "${id}" actualizado correctamente.`);
      await cargarTodo();
      if (onMetaActualizada) onMetaActualizada();
    } catch (err) {
      notificar(false, err.message);
    } finally {
      setGuardandoVeh(false);
    }
  };

  // --- Guardar / Eliminar Usuario ---
  const abrirNuevoUsuario = () => {
    setModalUsr({
      nuevo: true,
      username: '',
      password: '',
      rol: 'cliente',
      vehiculos: []
    });
  };

  const abrirEditarUsuario = (u) => {
    setModalUsr({
      nuevo: false,
      id: u.id,
      username: u.username,
      password: '',
      rol: u.rol,
      vehiculos: [...(u.vehiculos || [])]
    });
  };

  const guardarUsuario = async (e) => {
    e.preventDefault();
    setGuardandoUsr(true);
    try {
      const url = modalUsr.nuevo
        ? getApiUrl('/api/admin/usuarios')
        : getApiUrl(`/api/admin/usuarios/${modalUsr.id}`);
      const res = await fetch(url, {
        method: modalUsr.nuevo ? 'POST' : 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`
        },
        body: JSON.stringify({
          username: modalUsr.username,
          password: modalUsr.password,
          rol: modalUsr.rol,
          vehiculos: modalUsr.vehiculos
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error guardando usuario');
      setModalUsr(null);
      notificar(true, modalUsr.nuevo ? `Usuario "${modalUsr.username}" creado.` : `Usuario "${modalUsr.username}" actualizado.`);
      await cargarTodo();
    } catch (err) {
      notificar(false, err.message);
    } finally {
      setGuardandoUsr(false);
    }
  };

  const eliminarUsuario = async (u) => {
    if (!window.confirm(`¿Eliminar definitivamente al usuario "${u.username}"?`)) return;
    try {
      const res = await fetch(getApiUrl(`/api/admin/usuarios/${u.id}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${auth.token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar');
      notificar(true, `Usuario "${u.username}" eliminado.`);
      cargarTodo();
    } catch (err) {
      notificar(false, err.message);
    }
  };

  const toggleItemEnArray = (arr, item) =>
    arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];

  const todosDispositivosIds = vehiculos.map((v) => v.dispositivo_id);

  return (
    <div className="w-full h-full overflow-y-auto bg-zinc-950 p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5 pb-12">
        {/* Pestañas + Acción */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111114] border border-zinc-800/80 rounded-xl p-3">
          <div className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setTab('vehiculos')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                tab === 'vehiculos' ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>Flota ({vehiculos.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('usuarios')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                tab === 'usuarios' ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Usuarios ({usuarios.length})</span>
            </button>
          </div>

          {tab === 'vehiculos' ? (
            <button
              type="button"
              onClick={abrirNuevoVehiculo}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Registrar vehículo</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={abrirNuevoUsuario}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo usuario</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between ${
              feedback.ok
                ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300'
                : 'bg-red-950/50 border-red-800 text-red-300'
            }`}
          >
            <span>{feedback.texto}</span>
            <button type="button" onClick={() => setFeedback(null)} className="text-zinc-400 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* TAB VEHÍCULOS */}
        {tab === 'vehiculos' && (
          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl overflow-hidden">
            {cargando ? (
              <div className="p-10 text-center text-xs text-zinc-500">Cargando flota...</div>
            ) : vehiculos.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-500">No hay vehículos registrados todavía.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800/80 text-[10px] uppercase tracking-wider text-zinc-500">
                      <th className="py-3 px-4 font-semibold">Dispositivo / Alias</th>
                      <th className="py-3 px-4 font-semibold">Placa / Tipo</th>
                      <th className="py-3 px-4 font-semibold">Estado & Hardware</th>
                      <th className="py-3 px-4 font-semibold">Límite Vel.</th>
                      <th className="py-3 px-4 font-semibold">Clientes Asignados</th>
                      <th className="py-3 px-4 font-semibold text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {vehiculos.map((v) => (
                      <tr key={v.dispositivo_id} className="hover:bg-zinc-900/50 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2.5">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: v.color || '#06b6d4' }} />
                            <div>
                              <div className="font-semibold text-white">{v.alias || v.dispositivo_id}</div>
                              <div className="text-[11px] font-mono text-zinc-500">{v.dispositivo_id}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-mono text-zinc-200">{v.placa || '—'}</div>
                          <div className="text-[11px] text-zinc-500">{v.tipo}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className={`w-1.5 h-1.5 rounded-full ${v.en_linea ? 'bg-emerald-500' : 'bg-zinc-600'}`} />
                            <span className={`text-[11px] font-mono ${v.en_linea ? 'text-emerald-400' : 'text-zinc-500'}`}>
                              {v.en_linea ? 'EN LÍNEA' : 'OFFLINE'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[10px] font-mono text-zinc-500">
                            {v.firmware_version && (
                              <span className="inline-flex items-center gap-1 text-zinc-400">
                                <Cpu className="w-3 h-3" /> v{v.firmware_version}
                              </span>
                            )}
                            {v.wifi_ssid && (
                              <span className="inline-flex items-center gap-1">
                                <Wifi className="w-3 h-3" /> {v.wifi_ssid}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-zinc-300 tabular-nums">
                          {v.limite_velocidad} km/h
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap gap-1">
                            {v.usuarios.length === 0 ? (
                              <span className="text-[11px] text-zinc-600">Solo admin</span>
                            ) : (
                              v.usuarios.map((u) => (
                                <span
                                  key={u.id}
                                  className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300"
                                >
                                  {u.username}
                                </span>
                              ))
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => abrirEditarVehiculo(v)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Editar</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB USUARIOS */}
        {tab === 'usuarios' && (
          <div className="bg-[#111114] border border-zinc-800/80 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800/80 text-[10px] uppercase tracking-wider text-zinc-500">
                    <th className="py-3 px-4 font-semibold">Usuario</th>
                    <th className="py-3 px-4 font-semibold">Rol</th>
                    <th className="py-3 px-4 font-semibold">Vehículos con acceso</th>
                    <th className="py-3 px-4 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {usuarios.map((u) => (
                    <tr key={u.id} className="hover:bg-zinc-900/50 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-400">
                            {u.rol === 'admin' ? <Shield className="w-3.5 h-3.5 text-red-400" /> : <User className="w-3.5 h-3.5" />}
                          </div>
                          <div>
                            <div className="font-semibold text-white">{u.username}</div>
                            <div className="text-[10px] font-mono text-zinc-500">ID #{u.id}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-mono uppercase font-semibold border ${
                            u.rol === 'admin'
                              ? 'bg-red-500/10 border-red-500/30 text-red-400'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                          }`}
                        >
                          {u.rol}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        {u.rol === 'admin' ? (
                          <span className="text-[11px] text-zinc-500">Acceso total a toda la flota</span>
                        ) : u.vehiculos.length === 0 ? (
                          <span className="text-[11px] text-zinc-600">Sin vehículos asignados</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {u.vehiculos.map((devId) => (
                              <span
                                key={devId}
                                className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-300"
                              >
                                {devId}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => abrirEditarUsuario(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Editar</span>
                          </button>
                          {u.username !== auth.username && (
                            <button
                              type="button"
                              onClick={() => eliminarUsuario(u)}
                              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-red-950/60 border border-zinc-800 hover:border-red-800 text-zinc-400 hover:text-red-400 transition-colors"
                              title="Eliminar usuario"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* MODAL EDITAR / REGISTRAR VEHÍCULO */}
      {modalVeh && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={guardarVehiculo}
            className="bg-[#111114] border border-zinc-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-sm font-semibold text-white">
                {modalVeh.nuevo ? 'Registrar Vehículo' : `Configurar ${modalVeh.dispositivo_id}`}
              </h3>
              <button type="button" onClick={() => setModalVeh(null)} className="text-zinc-500 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">ID Dispositivo (ESP32)</label>
                <input
                  type="text"
                  required
                  disabled={!modalVeh.nuevo}
                  value={modalVeh.dispositivo_id}
                  onChange={(e) => setModalVeh({ ...modalVeh, dispositivo_id: e.target.value })}
                  placeholder="Ej: Camion-3"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white font-mono disabled:opacity-50 focus:outline-none focus:border-zinc-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Alias / Nombre legible</label>
                  <input
                    type="text"
                    value={modalVeh.alias}
                    onChange={(e) => setModalVeh({ ...modalVeh, alias: e.target.value })}
                    placeholder="Ej: Blindado Norte"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-zinc-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Placa</label>
                  <input
                    type="text"
                    value={modalVeh.placa}
                    onChange={(e) => setModalVeh({ ...modalVeh, placa: e.target.value })}
                    placeholder="Ej: 4521-TXB"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-zinc-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Tipo de unidad</label>
                  <input
                    type="text"
                    value={modalVeh.tipo}
                    onChange={(e) => setModalVeh({ ...modalVeh, tipo: e.target.value })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-zinc-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Límite velocidad (km/h)</label>
                  <input
                    type="number"
                    min="10"
                    max="200"
                    value={modalVeh.limite_velocidad}
                    onChange={(e) => setModalVeh({ ...modalVeh, limite_velocidad: e.target.value })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-zinc-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1.5">Color en el mapa</label>
                <div className="flex items-center gap-2">
                  {COLORES_FLOTA.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setModalVeh({ ...modalVeh, color: c })}
                      className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform ${
                        modalVeh.color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#111114] scale-110' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    >
                      {modalVeh.color === c && <Check className="w-3 h-3 text-black" strokeWidth={3} />}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1.5">Clientes con acceso</label>
                <div className="flex flex-wrap gap-1.5">
                  {usuarios
                    .filter((u) => u.rol !== 'admin')
                    .map((u) => {
                      const sel = modalVeh.usuario_ids.includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() =>
                            setModalVeh({ ...modalVeh, usuario_ids: toggleItemEnArray(modalVeh.usuario_ids, u.id) })
                          }
                          className={`px-2.5 py-1 rounded-lg border text-xs transition-colors ${
                            sel
                              ? 'bg-red-500/15 border-red-500/50 text-white'
                              : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                          }`}
                        >
                          {u.username}
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
              <button
                type="button"
                onClick={() => setModalVeh(null)}
                className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-xs text-zinc-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoVeh}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white"
              >
                {guardandoVeh ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL CREAR / EDITAR USUARIO */}
      {modalUsr && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={guardarUsuario}
            className="bg-[#111114] border border-zinc-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-sm font-semibold text-white">
                {modalUsr.nuevo ? 'Crear Usuario' : `Editar Usuario: ${modalUsr.username}`}
              </h3>
              <button type="button" onClick={() => setModalUsr(null)} className="text-zinc-500 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Nombre de usuario</label>
                <input
                  type="text"
                  required
                  disabled={!modalUsr.nuevo}
                  value={modalUsr.username}
                  onChange={(e) => setModalUsr({ ...modalUsr, username: e.target.value })}
                  placeholder="Ej: operador1"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white font-mono disabled:opacity-50 focus:outline-none focus:border-zinc-600"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {modalUsr.nuevo ? 'Contraseña' : 'Nueva contraseña (dejar vacío para mantener actual)'}
                </label>
                <input
                  type="password"
                  required={modalUsr.nuevo}
                  value={modalUsr.password}
                  onChange={(e) => setModalUsr({ ...modalUsr, password: e.target.value })}
                  placeholder="••••••"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-zinc-600"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Rol</label>
                <select
                  value={modalUsr.rol}
                  onChange={(e) => setModalUsr({ ...modalUsr, rol: e.target.value })}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-zinc-600"
                >
                  <option value="cliente">Cliente (solo vehículos asignados)</option>
                  <option value="admin">Administrador (control total + OTA)</option>
                </select>
              </div>

              {modalUsr.rol !== 'admin' && (
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1.5">Vehículos asignados</label>
                  <div className="flex flex-wrap gap-1.5">
                    {todosDispositivosIds.length === 0 ? (
                      <span className="text-zinc-500">Aún no hay vehículos disponibles</span>
                    ) : (
                      todosDispositivosIds.map((devId) => {
                        const sel = modalUsr.vehiculos.includes(devId);
                        return (
                          <button
                            key={devId}
                            type="button"
                            onClick={() =>
                              setModalUsr({ ...modalUsr, vehiculos: toggleItemEnArray(modalUsr.vehiculos, devId) })
                            }
                            className={`px-2.5 py-1 rounded-lg border font-mono text-xs transition-colors ${
                              sel
                                ? 'bg-red-500/15 border-red-500/50 text-white'
                                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                            }`}
                          >
                            {devId}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
              <button
                type="button"
                onClick={() => setModalUsr(null)}
                className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-xs text-zinc-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoUsr}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white"
              >
                {guardandoUsr ? 'Guardando...' : modalUsr.nuevo ? 'Crear usuario' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
