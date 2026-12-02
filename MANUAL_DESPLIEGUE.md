# 🚛 TRACE-MIN — Manual de Instalación y Despliegue Paso a Paso

Guía completa para poner en funcionamiento el sistema de telemetría y seguimiento satelital **TRACE-MIN** en cualquier máquina (servidor local, PC de desarrollo o entorno de producción).

## Actualización de diciembre de 2026

- El backend requiere `JWT_SECRET` de al menos 32 bytes y `POSTGRES_PASSWORD` en el entorno. Los usuarios deben volver a iniciar sesión después del cambio de secreto. La base nueva se inicia sin cuentas de demostración. `backend/seed.ts` crea el primer administrador con una contraseña indicada en `SEED_ADMIN_PASSWORD`.
- En una instalación existente, la base de datos de la imagen HA puede estar en el sistema de archivos del contenedor. Antes de recrearla, respalda y prueba la restauración. Migra el directorio de datos con PostgreSQL detenido al volumen `db_data_persistente`, que se monta en `/home/postgres/pgdata/data`. Conserva ese montaje si reviertes el código a una revisión anterior.
- Compila el sketch `firmware/esp32_tracemin/esp32_tracemin.ino` con Arduino-ESP32, ArduinoJson 7, placa ESP32S3 Dev Module, flash de 16 MB y esquema `Custom`. El archivo `partitions.csv` incluido reserva el espacio de LittleFS. Selecciona OPI PSRAM cuando la placa sea el modelo N16R8 y deja desactivado el borrado completo al cargar. Verifica el modelo antes de conectar por USB.
- Configura el servidor HTTPS y el ID del equipo. En el monitor serie a 115200, con fin de línea, envía `CLAVE ` seguido de la clave del equipo. El servidor conserva únicamente su hash SHA-256 en `TRACE_DEVICE_KEYS`. Comprueba la versión en **Firmware** y la recepción de posiciones en el mapa.
- Las listas `TRACE_LEGACY_DEVICES` y `TRACE_LEGACY_BRIDGES` mantienen rutas anteriores durante la transición. Retira los IDs después de probar la instalación manual y el nuevo aprovisionamiento. La cola LittleFS tiene capacidad finita y reduce el muestreo a 15 segundos sin Wi-Fi.
- Comprueba `/api/ready` después del despliegue. El control remoto de actuadores queda deshabilitado y el firmware se instala por USB.

> [!NOTE]
> **Aviso para Desarrolladores y Agentes de IA:**  
> Este manual describe el despliegue específico del sistema **TRACE-MIN**.  
> Si tu objetivo es **integrar otro sistema derivado (Sistema 4 o N-ésimo) compartiendo la misma URL fija permanente de Internet (`https://chummy-conductor-wilt.ngrok-free.dev`)**, utiliza la guía de arquitectura maestra:  
> 📄 [MANUAL_EXPONER_SISTEMAS_INTERNET.md](file:///c:/xampp/htdocs/teleco/MANUAL_EXPONER_SISTEMAS_INTERNET.md).

---

## 📋 Arquitectura del Sistema

```
                        📱 Dispositivos Móviles / APK Android
                       (GPS nativo, Fake GPS, Sensor Hub)
                                        │
                         📡 HTTP POST / WebSocket
                                        ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        🖥️ SERVIDOR (Docker Stack)                      │
│                                                                        │
│   🌐 Frontend (Nginx)        ⚙️ Backend (Fastify API)   🗄️ Base de Datos │
│      Puerto: 8080 / 8443         Puerto: 3001          (TimescaleDB)   │
│      Dashboard Web SPA           Telemetría + WS          Puerto: 5432 │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 🛠️ Requisitos Previos

Antes de comenzar, asegúrate de tener instalado en la máquina anfitriona:

1. **Docker y Docker Desktop** (o Docker Engine + Docker Compose v2).  
   👉 [Descargar Docker Desktop](https://www.docker.com/products/docker-desktop/)
2. **Git** para clonar el repositorio.  
   👉 [Descargar Git](https://git-scm.com/)
3. *(Opcional)* **Tailscale** si deseas acceder de forma remota y segura a través de Internet sin abrir puertos en tu router.  
   👉 [Descargar Tailscale](https://tailscale.com/)
4. *(Opcional, solo si vas a compilar la APK Android en esa máquina)*:
   * Node.js v20 o superior.
   * Java JDK 21 (LTS).
   * Android Studio o Android Command Line Tools (SDK Platform 37).

---

## 🚀 PASO 1: Clonar el Repositorio

Abre una terminal (PowerShell, CMD o Bash) y ejecuta:

```bash
git clone https://github.com/luipv2409/telecomunicaciones.git
cd telecomunicaciones
```

---

## 🐳 PASO 2: Levantar el Servidor con Docker

TRACE-MIN viene completamente empaquetado en contenedores. Para compilar y levantar los 3 servicios (Base de Datos, Backend y Frontend), ejecuta:

```bash
docker compose up -d --build
```

### ¿Qué hace este comando?
* **`db-1` (TimescaleDB / PostGIS):** Levanta la base de datos en el puerto `5432` y ejecuta automáticamente el script `init.sql` (creando las tablas de telemetría, usuarios, vehículos y geocercas).
* **`backend-1` (Fastify Node.js):** Levanta el motor de telemetría en el puerto `3001` (`0.0.0.0:3001`).
* **`frontend-1` (Nginx + React SPA):** Levanta el panel web en el puerto `8080` (HTTP) y `8443` (HTTPS).

### Verificar que todo esté corriendo:
```bash
docker ps
```
Deberás ver los 3 contenedores con estado `Up` y sus puertos asignados.

---

## 💻 PASO 3: Acceder al Panel de Control Web

Abre tu navegador web favorito e ingresa a:

* **En la misma PC:** [http://localhost:8080](http://localhost:8080)
* **Vía Internet (Pública Permanente con SSL):** [https://chummy-conductor-wilt.ngrok-free.dev/teleco/](https://chummy-conductor-wilt.ngrok-free.dev/teleco/)
* **Desde otra PC en la misma red local:** `http://<IP_LOCAL_DE_LA_PC>:8080`
* **Vía Tailscale (cualquier lugar del mundo):** `http://<IP_TAILSCALE>:8080`

### 🔑 Credenciales de Acceso Iniciales:
| Usuario | Contraseña | Rol | Descripción |
|---|---|---|---|
| **`admin`** | `1234` | Administrador | Acceso total a toda la flota, histórico, geocercas y alertas |
| **`cliente1`** | `1234` | Cliente | Acceso filtrado a vehículos asignados |
| **`cliente2`** | `1234` | Cliente | Acceso filtrado a vehículos asignados |

---

## 📱 PASO 4: Conectar la APK de Android (Celular)

### Opción A: Conexión Automática por Internet (Recomendada)
1. Instala la APK en tu teléfono.
2. Abre la app **TRACE-MIN**.
3. En la esquina superior derecha, toca el botón **⚙️ Servidor**.
4. Toca el botón de acceso rápido **🚀 Internet (Ngrok)** (configura automáticamente `https`, `chummy-conductor-wilt.ngrok-free.dev/teleco`).
5. Toca **📡 Probar Conexión**. Debe responder: **`✅ Conexión exitosa con el servidor TRACE-MIN`**.
6. Toca **Guardar y Aplicar**.

### Opción B: Conexión Local o Tailscale
1. Abre **⚙️ Servidor** en la APK.
2. Toca **🌐 Tailscale** o **💻 Local** (o escribe la IP de la máquina).
3. Toca **Guardar y Aplicar**.

---

## 📡 PASO 5: Probar Transmisión de Sensores en Vivo

### Desde la APK Android (GPS Físico o Fake GPS):
1. En la pantalla principal de la APK, toca **"📡 Transmisión de Sensores"**.
2. Ingresa un identificador para tu vehículo (ej. `camion-01`).
3. Toca **"Iniciar Transmisión"**.
4. Verás en pantalla las coordenadas GPS y el contador de paquetes transmitidos (`📦 Paquetes transmitidos: 1, 2, 3...`) subiendo cada segundo.
5. En el panel Web de tu PC verás aparecer el vehículo en el mapa y desplazarse en tiempo real.

---

## 🔨 PASO 6: Cómo Recompilar la APK (Opcional para Desarrolladores)

Si realizas cambios en el código del frontend y deseas generar un nuevo archivo `.apk`:

```powershell
# 1. Ir a la carpeta del frontend
cd frontend

# 2. Instalar dependencias si es la primera vez
npm install

# 3. Compilar el frontend web
npm run build

# 4. Sincronizar activos con el proyecto nativo Android
npx cap sync android

# 5. Compilar la APK con Gradle
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
cd android
.\gradlew.bat assembleDebug
```

La APK recién generada se ubicará en:
`frontend/android/app/build/outputs/apk/debug/app-debug.apk`

---

## ❓ Solución de Problemas Frecuentes (FAQ)

### 1. Error de puerto ocupado (Port already allocated)
Si al ejecutar `docker compose up` recibes un error indicando que el puerto `3001`, `8080` o `5432` ya está en uso por otro programa:
* Edita el archivo `docker-compose.yml`.
* Cambia el puerto izquierdo del servicio conflictivo por un puerto libre verificado (ejemplo: `8090`, `9000`).
* **Consulta siempre la lista de puertos ocupados en el host** en [MANUAL_EXPONER_SISTEMAS_INTERNET.md](file:///c:/xampp/htdocs/teleco/MANUAL_EXPONER_SISTEMAS_INTERNET.md) para no colisionar con XAMPP, Jellyfin u otros contenedores.

### 2. La APK dice "Tiempo de espera agotado (Timeout 6s)"
* Verifica que el celular y la PC estén en la misma red Wi-Fi o ambos tengan **Tailscale activo y conectado**.
* En Windows, asegúrate de que el Firewall permita conexiones entrantes a Docker Desktop.

### 3. La Web no actualiza los camiones en tiempo real
* Asegúrate de acceder por `http://localhost:8080` (o `http://<IP>:8080`).
* Verifica que el WebSocket esté conectado (en la consola del navegador `F12` no deben haber errores de conexión en `/ws`).

---

## 🛑 Detener o Reiniciar el Servidor

```bash
# Detener los contenedores
docker compose down

# Reiniciar y recompilar tras cambios
docker compose up -d --build

# Ver logs en vivo del backend
docker compose logs -f backend
```

---

## 🌐 Integración Multi-Sistema con la URL Maestra de Internet

TRACE-MIN opera como **Sistema 3** compartiendo la URL fija pública permanente con los demás sistemas de la máquina:
* Web: [https://chummy-conductor-wilt.ngrok-free.dev/teleco/](https://chummy-conductor-wilt.ngrok-free.dev/teleco/)
* API: `https://chummy-conductor-wilt.ngrok-free.dev/teleco/api/`
* WebSocket: `wss://chummy-conductor-wilt.ngrok-free.dev/teleco/ws`

Para desplegar un **Cuarto (o N-ésimo) sistema** en esta misma máquina utilizando esta misma URL, entrega a tu agente de IA el manual de arquitectura:  
👉 [MANUAL_EXPONER_SISTEMAS_INTERNET.md](file:///c:/xampp/htdocs/teleco/MANUAL_EXPONER_SISTEMAS_INTERNET.md).


Con tu celular o PC, conéctate a la red Wi-Fi: TRACEMIN-ESP32 (clave: tracemin123).
Se abrirá la página web en http://192.168.4.1.
