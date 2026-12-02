/*
  =============================================================================
  PROYECTO: TRACE-MIN / TELEMETRIA VEHICULAR RESILIENTE
  PLACA:    ESP32-S3 N16R8 (YD-ESP32-S3 USB-C)
  VERSION:  3.0 - NUBE (trace.cybersec7.xyz) + GESTOR MULTI-RED WI-FI
  =============================================================================

  DESCRIPCION DEL SISTEMA:
  1. Sensores Fisicos Montados:
     - Ultrasonico HC-SR04: TRIG = GPIO 6, ECHO = GPIO 7 (VCC a 5V, GND comun)
     - GPS NEO-6M:          RX = GPIO 16, TX = GPIO 17 (Serial1 a 9600 baud)
     - MPU-6050 (Montado):  SDA = GPIO 4, SCL = GPIO 5 (Presencia estetica)
     - LED Estado:          GPIO 2 (parpadeo segun conexion y envios)
     - Boton BOOT:          GPIO 0 (mantener 3 seg = pausar reconexion 5 min)

  2. Puente de Sensores del Celular (GPS + Acelerometro + Giroscopo):
     - El ESP32 consulta al servidor (/api/puente/gps?id=celular-1) o recibe
       directo en http://<IP_ESP32>/api/sensor los datos del smartphone.
     - Empaqueta todo y lo envia via POST /api/telemetria.

  3. Destino por defecto: https://trace.cybersec7.xyz (HTTPS, puerto 443)
     publicado por Cloudflare Tunnel en japon-server.

  4. GESTOR MULTI-RED WI-FI (NUEVO):
     - Guarda hasta 8 redes Wi-Fi en memoria flash (NVS).
     - Al encender o al perder la conexion, escanea y se conecta sola a la
       red guardada con MEJOR SENAL que este en rango.
     - Portal web intuitivo siempre disponible:
         a) Conectate a la red Wi-Fi "TRACEMIN-ESP32" (clave: tracemin123).
            El celular abrira el portal solo (o entra a http://192.168.4.1).
         b) Si el ESP32 ya tiene internet, tambien puedes abrir
            http://<IP_DEL_ESP32> desde la misma red.
     - Desde el portal: ver redes cercanas con su senal, conectar, guardar
       redes para despues, olvidar redes y cambiar el servidor.
  =============================================================================
*/

#include "portal_html.h"
#include "certificados.h"
#include "cola_telemetria.h"
#include <Arduino.h>
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_random.h>
#include <esp_task_wdt.h>
#include <sys/time.h>

// =============================================================================
//  CONFIGURACION RAPIDA: MODIFICA AQUI PARA TU ENTORNO
// =============================================================================
#define FIRMWARE_VERSION "3.3-manual"

// Marca embebida en el binario .bin para que el servidor detecte la version
// sola
extern const char MARCA_BINARIO_OTA[] __attribute__((used)) =
    "TRACEMIN_FW:" FIRMWARE_VERSION "|";

// Cada vez que cambies CONFIG_VERSION, el ESP32 reemplaza la configuracion del
// SERVIDOR guardada en flash por los valores DEFAULT de abajo (una sola vez).
// Las redes Wi-Fi guardadas NO se borran.
#define CONFIG_VERSION 3

// 'true' = SIEMPRE usar los valores DEFAULT del servidor en cada arranque
// (ignora lo que configures desde el portal). Recomendado: false.
#define FORZAR_CONFIG_POR_DEFECTO false

// Red Wi-Fi inicial que se agrega a la lista de redes guardadas
#define DEFAULT_SSID "Xiaomi"    // Hotspot de tu celular
#define DEFAULT_CLAVE "12345678" // Contrasena del hotspot

// Servidor de telemetria (Cloudflare Tunnel -> japon-server)
#define DEFAULT_HOST "trace.cybersec7.xyz" // Dominio publico TRACE-MIN
#define DEFAULT_PUERTO "443"               // 443 = HTTPS
#define DEFAULT_DISPOSITIVO "Camion-1"     // ID del vehiculo en la BD
#define DEFAULT_PUENTE "celular-1"         // ID del puente en /simulador

// =============================================================================
//  ASIGNACION DE PINES DE HARDWARE
// =============================================================================
#define PIN_LED_ESTADO 2 // LED indicador de estado
#define PIN_BOTON_BOOT 0 // Boton BOOT

// Sensor Ultrasonico HC-SR04
#define PIN_TRIG 6
#define PIN_ECHO 7

// Sensor GPS NEO-6M (UART Hardware Serial1)
#define PIN_GPS_RX 16 // Conectado al pin TX del modulo NEO-6M
#define PIN_GPS_TX 17 // Conectado al pin RX del modulo NEO-6M
#define GPS_BAUDRATE 9600

// Parametros de Red y Tiempos
#define PUERTO_DNS 53
#define WDT_TIMEOUT_S 30
#define MAX_REDES_GUARDADAS 8
#define MAX_REDES_VISIBLES 25
static const char *SSID_PORTAL = "TRACEMIN-ESP32";
static const char *CLAVE_PORTAL = "tracemin123";
static const uint32_t INTERVALO_CONSULTA_MS = 2000; // Envio cada 2 segundos
static const uint32_t INTERVALO_SIN_WIFI_MS = 15000;
static const uint32_t EDAD_MAXIMA_GPS_MS = 60000;
static const uint32_t TIMEOUT_CONEXION_WIFI_MS = 15000;
static const uint32_t ESPERA_MIN_REINTENTO_MS = 10000;
static const uint32_t ESPERA_MAX_REINTENTO_MS = 60000;
static const uint32_t PAUSA_BOTON_BOOT_MS = 300000; // 5 minutos

// Configuracion del servidor guardada en NVS
struct Configuracion {
  String host;
  String puerto;
  String dispositivo;
  String puente;
};

// Red Wi-Fi guardada en NVS
struct RedGuardada {
  String ssid;
  String clave;
};

// Red Wi-Fi detectada en el ultimo escaneo
struct RedVisible {
  String ssid;
  int32_t rssi;
  bool segura;
  uint8_t canal;
};

// Estados del gestor de conexion Wi-Fi
enum EstadoWifi : uint8_t {
  WF_INACTIVO,
  WF_ESCANEANDO,
  WF_INTENTANDO,
  WF_CONECTADO,
  WF_ESPERA
};

// =============================================================================
//  ESTRUCTURA DE DATOS UNIFICADA DE TELEMETRIA
// =============================================================================
struct TelemetriaData {
  double latitud;
  double longitud;
  float velocidad;
  float altitud;
  float rumbo;
  float bateria;
  float voltaje;
  float temperatura;
  float vibracion;
  float pitch;
  float roll;
  float acel_x;
  float acel_y;
  float acel_z;
  float distancia_cm;
  bool puerta_abierta;
  String timestamp_origen;
  bool fuente_celular_activa;
};

// Variables Globales
Preferences memoria;     // Namespace "tracemin"  (servidor)
Preferences memoriaWifi; // Namespace "trace_wifi" (redes guardadas)
WebServer servidor(80);
DNSServer dnsServer;
Configuracion cfg;
TelemetriaData telemetria;

HardwareSerial gpsSerial(1);

// Clientes HTTP persistentes (reutilizan la conexion TLS con Cloudflare)
WiFiClientSecure clienteSeguro;
WiFiClient clientePlano;

String ultimoTimestampPuente = "";
String estadoSistema = "Iniciando...";
uint32_t paquetesEnviados = 0;
uint32_t ultimaConsulta = 0;
uint32_t tiempoPresionBoot = 0;

// Credencial asociada al servidor y al identificador configurados al aprovisionar.
String claveDispositivo;
String origenCredencial;
String dispositivoCredencial;
String sketchMd5Actual;
ColaTelemetria colaTelemetria;
uint32_t siguienteEnvio = 0;
uint32_t lecturaCelularLocal = 0;

// Redes guardadas
RedGuardada redesGuardadas[MAX_REDES_GUARDADAS];
uint8_t numGuardadas = 0;

// Resultado del ultimo escaneo
RedVisible redesVisibles[MAX_REDES_VISIBLES];
uint8_t numVisibles = 0;
uint32_t tsUltimoEscaneo = 0;
uint32_t inicioEscaneo = 0;
bool escaneoEnCurso = false;

// Gestor de conexion
EstadoWifi estadoWifi = WF_INACTIVO;
String ssidIntento = "";
String claveIntento = "";
bool intentoManual = false;
bool guardarTrasConectar = false;
uint32_t inicioIntento = 0;
uint32_t proximoIntentoAuto = 0;
uint32_t esperaActualMs = ESPERA_MIN_REINTENTO_MS;
int8_t candidatos[MAX_REDES_GUARDADAS];
uint8_t numCandidatos = 0;
uint8_t idxCandidato = 0;
String ultimoErrorWifi = "";
volatile uint16_t razonDesconexion = 0;
bool pausaAuto = false;
uint32_t pausaAutoHasta = 0;

// Solicitud de conexion manual desde el portal
bool solicitudManual = false;
String ssidManual = "";
String claveManual = "";
bool guardarManualFlag = true;

// Buffer para lectura de NMEA del NEO-6M
String lineaNMEA = "";
bool neoGpsValido = false;
uint32_t neoUltimoFix = 0;
double neoLat = 0.0;
double neoLon = 0.0;
float neoVel = 0.0;

// =============================================================================
//  FUNCIONES DE HARDWARE: ULTRASONICO HC-SR04
// =============================================================================
void iniciarUltrasonico() {
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  digitalWrite(PIN_TRIG, LOW);
}

float leerDistanciaUltrasonico() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  // Timeout de 25000us (~4.2 metros maximo) para que NUNCA bloquee el loop
  unsigned long duracion = pulseIn(PIN_ECHO, HIGH, 25000);
  if (duracion == 0) {
    return -1.0f; // Fuera de rango o no conectado
  }

  float distancia = (float)duracion * 0.0343f / 2.0f;
  if (distancia < 2.0f || distancia > 400.0f) {
    return -1.0f;
  }
  return distancia;
}

// =============================================================================
//  FUNCIONES DE HARDWARE: GPS NEO-6M (SERIAL1 NO BLOQUEANTE)
// =============================================================================
void iniciarGPS() {
  gpsSerial.begin(GPS_BAUDRATE, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX);
}

void procesarNMEA(const String &nmea) {
  // Parsea sentencias basicas $GPRMC o $GNRMC
  if (nmea.startsWith("$GPRMC") || nmea.startsWith("$GNRMC")) {
    int idx = 0;
    int campo = 0;
    String campos[13];
    int start = 0;
    while (idx < (int)nmea.length() && campo < 13) {
      int coma = nmea.indexOf(',', start);
      if (coma == -1) {
        campos[campo++] = nmea.substring(start);
        break;
      }
      campos[campo++] = nmea.substring(start, coma);
      start = coma + 1;
      idx = start;
    }

    // campos[2] es 'A' (valido) o 'V' (sin fix)
    if (campo >= 8 && campos[2] == "A") {
      // Latitud: ddmm.mmmm
      double rawLat = campos[3].toDouble();
      int degLat = (int)(rawLat / 100);
      double minLat = rawLat - (degLat * 100);
      double decLat = degLat + (minLat / 60.0);
      if (campos[4] == "S")
        decLat = -decLat;

      // Longitud: dddmm.mmmm
      double rawLon = campos[5].toDouble();
      int degLon = (int)(rawLon / 100);
      double minLon = rawLon - (degLon * 100);
      double decLon = degLon + (minLon / 60.0);
      if (campos[6] == "W")
        decLon = -decLon;

      // Velocidad en nudos a km/h
      float nudos = campos[7].toFloat();
      float kmh = nudos * 1.852f;

      neoLat = decLat;
      neoLon = decLon;
      neoVel = kmh;
      neoGpsValido = true;
      neoUltimoFix = millis();
      if (campo >= 10 && campos[9].length() == 6 && campos[1].length() >= 6 &&
          time(nullptr) < 1700000000) {
        struct tm utc = {};
        utc.tm_year = 100 + campos[9].substring(4, 6).toInt();
        utc.tm_mon = campos[9].substring(2, 4).toInt() - 1;
        utc.tm_mday = campos[9].substring(0, 2).toInt();
        utc.tm_hour = campos[1].substring(0, 2).toInt();
        utc.tm_min = campos[1].substring(2, 4).toInt();
        utc.tm_sec = campos[1].substring(4, 6).toInt();
        const time_t epoca = mktime(&utc);
        if (epoca >= 1700000000) {
          struct timeval hora = {epoca, 0};
          settimeofday(&hora, nullptr);
        }
      }
    }
  }
}

void revisarGPSHardware() {
  while (gpsSerial.available() > 0) {
    char c = (char)gpsSerial.read();
    if (c == '\n' || c == '\r') {
      if (lineaNMEA.length() > 10) {
        procesarNMEA(lineaNMEA);
      }
      lineaNMEA = "";
    } else {
      if (lineaNMEA.length() < 120) {
        lineaNMEA += c;
      }
    }
  }
}

// =============================================================================
//  REDES WI-FI GUARDADAS (NVS "trace_wifi")
// =============================================================================
void persistirRedes() {
  memoriaWifi.begin("trace_wifi", false);
  memoriaWifi.putUChar("n", numGuardadas);
  for (uint8_t i = 0; i < MAX_REDES_GUARDADAS; i++) {
    String ks = "s" + String(i);
    String kp = "p" + String(i);
    if (i < numGuardadas) {
      memoriaWifi.putString(ks.c_str(), redesGuardadas[i].ssid);
      memoriaWifi.putString(kp.c_str(), redesGuardadas[i].clave);
    } else {
      if (memoriaWifi.isKey(ks.c_str()))
        memoriaWifi.remove(ks.c_str());
      if (memoriaWifi.isKey(kp.c_str()))
        memoriaWifi.remove(kp.c_str());
    }
  }
  memoriaWifi.end();
}

void cargarRedesGuardadas() {
  memoriaWifi.begin("trace_wifi", false);
  uint8_t n = memoriaWifi.getUChar("n", 0);
  if (n > MAX_REDES_GUARDADAS)
    n = MAX_REDES_GUARDADAS;
  numGuardadas = 0;
  for (uint8_t i = 0; i < n; i++) {
    String ks = "s" + String(i);
    String kp = "p" + String(i);
    String s = memoriaWifi.getString(ks.c_str(), "");
    if (s.length() == 0)
      continue;
    redesGuardadas[numGuardadas].ssid = s;
    redesGuardadas[numGuardadas].clave = memoriaWifi.getString(kp.c_str(), "");
    numGuardadas++;
  }
  memoriaWifi.end();
}

int buscarRedGuardada(const String &ssid) {
  for (uint8_t i = 0; i < numGuardadas; i++) {
    if (redesGuardadas[i].ssid == ssid)
      return i;
  }
  return -1;
}

// Guarda (o actualiza) una red. alInicio=true la deja como la mas reciente.
void guardarRed(const String &ssid, const String &clave, bool alInicio = true) {
  if (ssid.length() == 0)
    return;
  int existente = buscarRedGuardada(ssid);
  if (existente >= 0) {
    // Quitarla de su posicion actual
    for (int i = existente; i < numGuardadas - 1; i++)
      redesGuardadas[i] = redesGuardadas[i + 1];
    numGuardadas--;
  }
  if (numGuardadas >= MAX_REDES_GUARDADAS) {
    // Lista llena: se descarta la mas antigua (la ultima)
    numGuardadas = MAX_REDES_GUARDADAS - 1;
  }
  if (alInicio) {
    for (int i = numGuardadas; i > 0; i--)
      redesGuardadas[i] = redesGuardadas[i - 1];
    redesGuardadas[0].ssid = ssid;
    redesGuardadas[0].clave = clave;
  } else {
    redesGuardadas[numGuardadas].ssid = ssid;
    redesGuardadas[numGuardadas].clave = clave;
  }
  numGuardadas++;
  persistirRedes();
  Serial.printf("[WIFI] Red guardada en memoria: '%s' (%u/%u)\n", ssid.c_str(),
                numGuardadas, MAX_REDES_GUARDADAS);
}

void moverRedAlInicio(int idx) {
  if (idx <= 0 || idx >= numGuardadas)
    return;
  RedGuardada r = redesGuardadas[idx];
  for (int i = idx; i > 0; i--)
    redesGuardadas[i] = redesGuardadas[i - 1];
  redesGuardadas[0] = r;
  persistirRedes();
}

bool olvidarRed(const String &ssid) {
  int idx = buscarRedGuardada(ssid);
  if (idx < 0)
    return false;
  for (int i = idx; i < numGuardadas - 1; i++)
    redesGuardadas[i] = redesGuardadas[i + 1];
  numGuardadas--;
  redesGuardadas[numGuardadas].ssid = "";
  redesGuardadas[numGuardadas].clave = "";
  persistirRedes();
  Serial.printf("[WIFI] Red olvidada: '%s'\n", ssid.c_str());
  return true;
}

int buscarRedVisible(const String &ssid) {
  for (uint8_t i = 0; i < numVisibles; i++) {
    if (redesVisibles[i].ssid == ssid)
      return i;
  }
  return -1;
}

// =============================================================================
//  CONFIGURACION DEL SERVIDOR (NVS "tracemin")
// =============================================================================
void guardarConfiguracion() {
  memoria.begin("tracemin", false);
  memoria.putString("host", cfg.host);
  memoria.putString("puerto", cfg.puerto);
  memoria.putString("disp", cfg.dispositivo);
  memoria.putString("puente", cfg.puente);
  memoria.putUChar("ver", CONFIG_VERSION);
  memoria.end();
}

void cargarConfiguracion() {
  cargarRedesGuardadas();

  memoria.begin("tracemin", false);
  uint8_t ver = memoria.getUChar("ver", 0);

  // Migracion: el firmware anterior guardaba una sola red en "ssid"/"clave"
  String ssidAntiguo = "";
  String claveAntigua = "";
  if (memoria.isKey("ssid")) {
    ssidAntiguo = memoria.getString("ssid", "");
    memoria.remove("ssid");
  }
  if (memoria.isKey("clave")) {
    claveAntigua = memoria.getString("clave", "");
    memoria.remove("clave");
  }

  bool reescribir = FORZAR_CONFIG_POR_DEFECTO || ver != CONFIG_VERSION;
  if (reescribir) {
    cfg.host = DEFAULT_HOST;
    cfg.puerto = DEFAULT_PUERTO;
    cfg.dispositivo = DEFAULT_DISPOSITIVO;
    cfg.puente = DEFAULT_PUENTE;
    memoria.putString("host", cfg.host);
    memoria.putString("puerto", cfg.puerto);
    memoria.putString("disp", cfg.dispositivo);
    memoria.putString("puente", cfg.puente);
    memoria.putUChar("ver", CONFIG_VERSION);
    Serial.println("[CONFIG] Servidor actualizado a los valores DEFAULT.");
  } else {
    cfg.host = memoria.getString("host", DEFAULT_HOST);
    cfg.puerto = memoria.getString("puerto", DEFAULT_PUERTO);
    cfg.dispositivo = memoria.getString("disp", DEFAULT_DISPOSITIVO);
    cfg.puente = memoria.getString("puente", DEFAULT_PUENTE);
  }
  memoria.end();

  if (ssidAntiguo.length() > 0 && buscarRedGuardada(ssidAntiguo) < 0) {
    guardarRed(ssidAntiguo, claveAntigua, false);
  }
  if (reescribir && strlen(DEFAULT_SSID) > 0 &&
      buscarRedGuardada(DEFAULT_SSID) < 0) {
    guardarRed(DEFAULT_SSID, DEFAULT_CLAVE, false);
  }

  Serial.printf("[CONFIG ACTIVA] Servidor: %s:%s | Disp: %s | Puente: %s\n",
                cfg.host.c_str(), cfg.puerto.c_str(), cfg.dispositivo.c_str(),
                cfg.puente.c_str());
  Serial.printf("[CONFIG ACTIVA] Redes Wi-Fi guardadas: %u\n", numGuardadas);
  for (uint8_t i = 0; i < numGuardadas; i++) {
    Serial.printf("   %u. %s\n", i + 1, redesGuardadas[i].ssid.c_str());
  }

  // Valores por defecto para la simulacion inercial inicial
  telemetria.latitud = -17.3935;
  telemetria.longitud = -66.1570;
  telemetria.velocidad = 0.0;
  telemetria.altitud = 2570.0;
  telemetria.rumbo = 0.0;
  telemetria.bateria = 100.0;
  telemetria.voltaje = 3.85;
  telemetria.temperatura = 25.0;
  telemetria.vibracion = 1.0;
  telemetria.pitch = 0.0;
  telemetria.roll = 0.0;
  telemetria.acel_x = 0.0;
  telemetria.acel_y = 0.0;
  telemetria.acel_z = 9.81;
  telemetria.distancia_cm = -1.0;
  telemetria.puerta_abierta = false;
  telemetria.fuente_celular_activa = false;
}

bool configuracionCompleta() { return cfg.host.length() > 0; }

bool esConexionHttps() {
  String h = cfg.host;
  h.toLowerCase();
  return h.startsWith("https://") || h.indexOf("ngrok") >= 0 ||
         cfg.puerto == "443";
}

String urlBase() {
  String h = cfg.host;
  h.trim();
  bool https = esConexionHttps();
  String proto = https ? "https://" : "http://";

  if (h.startsWith("https://")) {
    h = h.substring(8);
  } else if (h.startsWith("http://")) {
    h = h.substring(7);
  }

  int barraIdx = h.indexOf('/');
  String dominio = (barraIdx >= 0) ? h.substring(0, barraIdx) : h;
  String subruta = (barraIdx >= 0) ? h.substring(barraIdx) : "";

  String p = cfg.puerto;
  p.trim();
  String strPuerto = "";
  if (p.length() > 0 && p != "80" && p != "443") {
    strPuerto = ":" + p;
  }

  while (subruta.endsWith("/")) {
    subruta.remove(subruta.length() - 1);
  }

  return proto + dominio + strPuerto + subruta;
}

void cerrarClientesHttp() {
  clienteSeguro.stop();
  clientePlano.stop();
}

void parpadearLed(uint32_t intervaloMs) {
  static uint32_t ultimoCambio = 0;
  static bool estado = false;
  if (millis() - ultimoCambio >= intervaloMs) {
    ultimoCambio = millis();
    estado = !estado;
    digitalWrite(PIN_LED_ESTADO, estado ? HIGH : LOW);
  }
}

// =============================================================================
//  GESTOR DE CONEXION WI-FI (NO BLOQUEANTE, MULTI-RED)
// =============================================================================
void alEventoWifi(WiFiEvent_t evento, WiFiEventInfo_t info) {
  if (evento == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    uint16_t r = info.wifi_sta_disconnected.reason;
    if (r != 8) { // 8 = ASSOC_LEAVE (desconexion solicitada por nosotros)
      razonDesconexion = r;
    }
  }
}

String describirRazon(uint16_t r) {
  switch (r) {
  case 2:
  case 14:
  case 15:
  case 202:
  case 204:
    return "Contrasena incorrecta";
  case 201:
  case 210:
  case 211:
  case 212:
    return "Red no encontrada o fuera de alcance";
  case 203:
    return "El router rechazo la conexion";
  case 200:
    return "Senal perdida (muy debil)";
  case 205:
    return "Fallo de conexion con el router";
  default:
    return "Error de conexion (codigo " + String(r) + ")";
  }
}

bool iniciarEscaneo() {
  if (escaneoEnCurso)
    return true;
  if (estadoWifi == WF_INTENTANDO)
    return false; // No escanear mientras se negocia una conexion
  WiFi.scanDelete();
  int16_t r = WiFi.scanNetworks(true, false);
  if (r == WIFI_SCAN_FAILED) {
    Serial.println("[WIFI] No se pudo iniciar el escaneo.");
    return false;
  }
  escaneoEnCurso = true;
  inicioEscaneo = millis();
  return true;
}

void revisarEscaneo() {
  if (!escaneoEnCurso)
    return;
  int16_t n = WiFi.scanComplete();
  if (n == WIFI_SCAN_RUNNING) {
    if (millis() - inicioEscaneo > 15000) {
      WiFi.scanDelete();
      escaneoEnCurso = false;
    }
    return;
  }
  escaneoEnCurso = false;
  if (n < 0)
    return;

  numVisibles = 0;
  for (int i = 0; i < n; i++) {
    String s = WiFi.SSID(i);
    if (s.length() == 0)
      continue; // Redes ocultas
    int32_t rssi = WiFi.RSSI(i);
    bool segura = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
    uint8_t canal = (uint8_t)WiFi.channel(i);

    int existente = buscarRedVisible(s);
    if (existente >= 0) {
      if (rssi > redesVisibles[existente].rssi) {
        redesVisibles[existente].rssi = rssi;
        redesVisibles[existente].canal = canal;
      }
      continue;
    }
    if (numVisibles >= MAX_REDES_VISIBLES) {
      int peor = 0;
      for (int j = 1; j < numVisibles; j++)
        if (redesVisibles[j].rssi < redesVisibles[peor].rssi)
          peor = j;
      if (rssi > redesVisibles[peor].rssi) {
        redesVisibles[peor] = {s, rssi, segura, canal};
      }
      continue;
    }
    redesVisibles[numVisibles++] = {s, rssi, segura, canal};
  }
  WiFi.scanDelete();

  // Ordenar por senal (mejor primero)
  for (int i = 1; i < numVisibles; i++) {
    RedVisible clave = redesVisibles[i];
    int j = i - 1;
    while (j >= 0 && redesVisibles[j].rssi < clave.rssi) {
      redesVisibles[j + 1] = redesVisibles[j];
      j--;
    }
    redesVisibles[j + 1] = clave;
  }
  tsUltimoEscaneo = millis();
  Serial.printf("[WIFI] Escaneo completo: %u redes visibles.\n", numVisibles);
}

void construirCandidatos() {
  numCandidatos = 0;
  int32_t rssiCand[MAX_REDES_GUARDADAS];
  for (uint8_t i = 0; i < numGuardadas; i++) {
    int v = buscarRedVisible(redesGuardadas[i].ssid);
    if (v < 0)
      continue;
    // Insercion ordenada por RSSI descendente
    int pos = numCandidatos;
    while (pos > 0 && rssiCand[pos - 1] < redesVisibles[v].rssi) {
      candidatos[pos] = candidatos[pos - 1];
      rssiCand[pos] = rssiCand[pos - 1];
      pos--;
    }
    candidatos[pos] = i;
    rssiCand[pos] = redesVisibles[v].rssi;
    numCandidatos++;
  }
}

void iniciarIntento(const String &ssid, const String &clave, bool manual,
                    bool guardar) {
  WiFi.disconnect(false);
  delay(50);
  razonDesconexion = 0;
  ssidIntento = ssid;
  claveIntento = clave;
  intentoManual = manual;
  guardarTrasConectar = guardar;
  if (manual)
    ultimoErrorWifi = "";
  if (clave.length() > 0) {
    WiFi.begin(ssid.c_str(), clave.c_str());
  } else {
    WiFi.begin(ssid.c_str());
  }
  inicioIntento = millis();
  estadoWifi = WF_INTENTANDO;
  estadoSistema = "Conectando a '" + ssid + "'...";
  Serial.printf("[WIFI] Conectando a '%s'%s...\n", ssid.c_str(),
                manual ? " (solicitado desde el portal)" : "");
}

void programarEspera() {
  estadoWifi = WF_ESPERA;
  uint32_t espera = esperaActualMs;
  // Si alguien esta usando el portal, escanear menos seguido para no molestar
  if (WiFi.softAPgetStationNum() > 0 && espera < 30000)
    espera = 30000;
  proximoIntentoAuto = millis() + espera;
  esperaActualMs *= 2;
  if (esperaActualMs > ESPERA_MAX_REINTENTO_MS)
    esperaActualMs = ESPERA_MAX_REINTENTO_MS;
}

void siguienteCandidatoOEspera() {
  idxCandidato++;
  if (idxCandidato < numCandidatos) {
    int i = candidatos[idxCandidato];
    iniciarIntento(redesGuardadas[i].ssid, redesGuardadas[i].clave, false,
                   false);
    return;
  }
  programarEspera();
}

void gestionarWifi() {
  revisarEscaneo();
  uint32_t ahora = millis();

  // 1. Solicitud manual desde el portal (prioridad maxima)
  if (solicitudManual) {
    solicitudManual = false;
    pausaAuto = false;
    iniciarIntento(ssidManual, claveManual, true, guardarManualFlag);
    return;
  }

  wl_status_t st = WiFi.status();

  // 2. Conexion establecida
  bool conectadoValido = (st == WL_CONNECTED);
  if (conectadoValido && estadoWifi == WF_INTENTANDO &&
      (ahora - inicioIntento < 800 || WiFi.SSID() != ssidIntento)) {
    conectadoValido = false; // Aun reporta la red anterior
  }
  if (conectadoValido) {
    if (estadoWifi != WF_CONECTADO) {
      String ssidActual = WiFi.SSID();
      estadoWifi = WF_CONECTADO;
      ultimoErrorWifi = "";
      esperaActualMs = ESPERA_MIN_REINTENTO_MS;
      if (intentoManual && guardarTrasConectar) {
        guardarRed(ssidActual, claveIntento, true);
      } else {
        int i = buscarRedGuardada(ssidActual);
        if (i > 0)
          moverRedAlInicio(i);
      }
      intentoManual = false;
      cerrarClientesHttp();
      estadoSistema = "Conectado a internet via '" + ssidActual + "'";
      Serial.printf("[WIFI OK] Conectado a '%s' | IP: %s | Senal: %d dBm\n",
                    ssidActual.c_str(), WiFi.localIP().toString().c_str(),
                    (int)WiFi.RSSI());
    }
    return;
  }

  // 3. Se perdio la conexion
  if (estadoWifi == WF_CONECTADO) {
    estadoWifi = WF_INACTIVO;
    cerrarClientesHttp();
    estadoSistema = "Conexion perdida, buscando redes guardadas...";
    Serial.println("[WIFI] Conexion perdida. Buscando redes guardadas...");
  }

  switch (estadoWifi) {
  case WF_INACTIVO:
    if (numGuardadas == 0)
      return; // Esperando que el usuario configure una red en el portal
    if (pausaAuto) {
      if ((int32_t)(ahora - pausaAutoHasta) < 0)
        return;
      pausaAuto = false;
    }
    if (iniciarEscaneo()) {
      estadoWifi = WF_ESCANEANDO;
    } else {
      programarEspera();
    }
    return;

  case WF_ESCANEANDO:
    if (escaneoEnCurso)
      return;
    construirCandidatos();
    if (numCandidatos == 0) {
      ultimoErrorWifi = "Ninguna red guardada esta en rango";
      programarEspera();
      return;
    }
    idxCandidato = 0;
    iniciarIntento(redesGuardadas[candidatos[0]].ssid,
                   redesGuardadas[candidatos[0]].clave, false, false);
    return;

  case WF_INTENTANDO: {
    uint32_t t = ahora - inicioIntento;
    bool fallo = false;
    if (t > TIMEOUT_CONEXION_WIFI_MS)
      fallo = true;
    else if (t > 2500 && razonDesconexion != 0)
      fallo = true;
    else if (t > 2500 && (st == WL_CONNECT_FAILED || st == WL_NO_SSID_AVAIL))
      fallo = true;
    if (!fallo)
      return;

    String motivo;
    if (razonDesconexion != 0)
      motivo = describirRazon(razonDesconexion);
    else if (st == WL_NO_SSID_AVAIL)
      motivo = "Red no encontrada o fuera de alcance";
    else
      motivo = "Tiempo de espera agotado";
    ultimoErrorWifi = "No se pudo conectar a '" + ssidIntento + "': " + motivo;
    Serial.printf("[WIFI] %s\n", ultimoErrorWifi.c_str());
    WiFi.disconnect(false);

    if (intentoManual) {
      // Volver al modo automatico (reconecta a las redes guardadas)
      intentoManual = false;
      estadoWifi = WF_INACTIVO;
      return;
    }
    siguienteCandidatoOEspera();
    return;
  }

  case WF_ESPERA:
    if ((int32_t)(ahora - proximoIntentoAuto) >= 0)
      estadoWifi = WF_INACTIVO;
    return;

  default:
    return;
  }
}

// =============================================================================
//  WEB SERVER: API JSON DEL PORTAL
// =============================================================================
void enviarCabecerasCors() {
  servidor.sendHeader("Access-Control-Allow-Origin", "*");
  servidor.sendHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  servidor.sendHeader("Access-Control-Allow-Headers", "Content-Type");
}

void responderJson(int codigo, JsonDocument &doc) {
  enviarCabecerasCors();
  servidor.sendHeader("Cache-Control", "no-store");
  String salida;
  serializeJson(doc, salida);
  servidor.send(codigo, "application/json", salida);
}

void responderError(int codigo, const String &mensaje) {
  JsonDocument doc;
  doc["ok"] = false;
  doc["error"] = mensaje;
  responderJson(codigo, doc);
}

bool leerCuerpoJson(JsonDocument &doc) {
  if (!servidor.hasArg("plain") ||
      deserializeJson(doc, servidor.arg("plain"))) {
    responderError(400, "JSON invalido");
    return false;
  }
  return true;
}

void paginaPortal() {
  servidor.sendHeader("Cache-Control", "no-store");
  servidor.send_P(200, "text/html; charset=utf-8", PAGINA_PORTAL);
}

void rutaApiEstado() {
  JsonDocument doc;
  bool conectado =
      (estadoWifi == WF_CONECTADO && WiFi.status() == WL_CONNECTED);

  const char *est;
  switch (estadoWifi) {
  case WF_CONECTADO:
    est = "conectado";
    break;
  case WF_INTENTANDO:
    est = "conectando";
    break;
  case WF_ESCANEANDO:
    est = "buscando";
    break;
  case WF_ESPERA:
    est = "espera";
    break;
  default:
    est = (numGuardadas > 0) ? "buscando" : "sin_redes";
    break;
  }
  if (pausaAuto && estadoWifi == WF_INACTIVO)
    est = "pausado";

  JsonObject w = doc["wifi"].to<JsonObject>();
  w["estado"] = est;
  w["ssid"] = conectado ? WiFi.SSID() : String("");
  w["ip"] = conectado ? WiFi.localIP().toString() : String("");
  w["rssi"] = conectado ? (int)WiFi.RSSI() : 0;
  w["intento"] = ssidIntento;
  w["error"] = ultimoErrorWifi;
  int32_t restante = (int32_t)(proximoIntentoAuto - millis());
  w["reintento_s"] =
      (estadoWifi == WF_ESPERA && restante > 0) ? (restante / 1000) : 0;
  w["guardadas"] = numGuardadas;

  JsonObject s = doc["servidor"].to<JsonObject>();
  s["host"] = cfg.host;
  s["puerto"] = cfg.puerto;
  s["url"] = urlBase();
  s["https"] = esConexionHttps();

  doc["dispositivo"] = cfg.dispositivo;
  doc["puente"] = cfg.puente;
  doc["paquetes"] = paquetesEnviados;
  doc["estado_tx"] = estadoSistema;
  doc["temp"] = temperatureRead();
  doc["distancia"] = telemetria.distancia_cm;
  doc["gps_fix"] = neoGpsValido;
  doc["celular"] = telemetria.fuente_celular_activa;

  JsonObject ap = doc["ap"].to<JsonObject>();
  ap["ssid"] = SSID_PORTAL;
  ap["ip"] = WiFi.softAPIP().toString();
  ap["clientes"] = WiFi.softAPgetStationNum();

  doc["uptime_s"] = millis() / 1000;
  doc["firmware"] = FIRMWARE_VERSION;
  doc["sketch_md5"] = sketchMd5Actual;
  responderJson(200, doc);
}


void rutaApiScan() {
  bool nuevo = servidor.hasArg("nuevo") && servidor.arg("nuevo") == "1";
  bool ocupado = false;
  if (!escaneoEnCurso &&
      (nuevo || tsUltimoEscaneo == 0 || millis() - tsUltimoEscaneo > 60000)) {
    if (!iniciarEscaneo())
      ocupado = true;
  }

  JsonDocument doc;
  doc["escaneando"] = escaneoEnCurso;
  doc["ocupado"] = ocupado;
  doc["edad_s"] =
      tsUltimoEscaneo ? (long)((millis() - tsUltimoEscaneo) / 1000) : -1L;
  bool conectado = (WiFi.status() == WL_CONNECTED);
  String actual = conectado ? WiFi.SSID() : String("");
  JsonArray arr = doc["redes"].to<JsonArray>();
  for (uint8_t i = 0; i < numVisibles; i++) {
    JsonObject o = arr.add<JsonObject>();
    o["ssid"] = redesVisibles[i].ssid;
    o["rssi"] = redesVisibles[i].rssi;
    o["seguro"] = redesVisibles[i].segura;
    o["canal"] = redesVisibles[i].canal;
    o["guardada"] = buscarRedGuardada(redesVisibles[i].ssid) >= 0;
    o["conectada"] = conectado && redesVisibles[i].ssid == actual;
  }
  responderJson(200, doc);
}

void rutaApiGuardadas() {
  JsonDocument doc;
  doc["max"] = MAX_REDES_GUARDADAS;
  bool conectado = (WiFi.status() == WL_CONNECTED);
  String actual = conectado ? WiFi.SSID() : String("");
  JsonArray arr = doc["redes"].to<JsonArray>();
  for (uint8_t i = 0; i < numGuardadas; i++) {
    JsonObject o = arr.add<JsonObject>();
    o["ssid"] = redesGuardadas[i].ssid;
    o["tiene_clave"] = redesGuardadas[i].clave.length() > 0;
    o["conectada"] = conectado && redesGuardadas[i].ssid == actual;
    int v = buscarRedVisible(redesGuardadas[i].ssid);
    o["en_rango"] = v >= 0;
    o["rssi"] = v >= 0 ? redesVisibles[v].rssi : 0;
  }
  responderJson(200, doc);
}

bool validarCredenciales(const String &ssid, const String &clave) {
  if (ssid.length() == 0 || ssid.length() > 32) {
    responderError(400, "Nombre de red invalido (1 a 32 caracteres)");
    return false;
  }
  if (clave.length() > 0 && (clave.length() < 8 || clave.length() > 63)) {
    responderError(400, "La contrasena debe tener entre 8 y 63 caracteres");
    return false;
  }
  return true;
}

void rutaApiConectar() {
  JsonDocument entrada;
  if (!leerCuerpoJson(entrada))
    return;
  String ssid = entrada["ssid"] | "";
  String clave = entrada["clave"] | "";
  bool guardar = entrada["guardar"] | true;
  bool usarGuardada = entrada["usar_guardada"] | false;

  if (usarGuardada) {
    int i = buscarRedGuardada(ssid);
    if (i < 0) {
      responderError(404, "Esa red no esta guardada");
      return;
    }
    clave = redesGuardadas[i].clave;
  }
  if (!validarCredenciales(ssid, clave))
    return;

  ssidManual = ssid;
  claveManual = clave;
  guardarManualFlag = guardar;
  solicitudManual = true;

  JsonDocument doc;
  doc["ok"] = true;
  doc["mensaje"] = "Conectando a " + ssid;
  responderJson(200, doc);
}

void rutaApiGuardarRed() {
  JsonDocument entrada;
  if (!leerCuerpoJson(entrada))
    return;
  String ssid = entrada["ssid"] | "";
  String clave = entrada["clave"] | "";
  if (!validarCredenciales(ssid, clave))
    return;
  guardarRed(ssid, clave, true);

  // Si estaba esperando sin redes en rango, reintentar enseguida
  if (estadoWifi == WF_ESPERA || estadoWifi == WF_INACTIVO) {
    estadoWifi = WF_INACTIVO;
    esperaActualMs = ESPERA_MIN_REINTENTO_MS;
  }
  JsonDocument doc;
  doc["ok"] = true;
  doc["guardadas"] = numGuardadas;
  responderJson(200, doc);
}

void rutaApiOlvidar() {
  JsonDocument entrada;
  if (!leerCuerpoJson(entrada))
    return;
  String ssid = entrada["ssid"] | "";
  if (!olvidarRed(ssid)) {
    responderError(404, "Esa red no esta guardada");
    return;
  }
  JsonDocument doc;
  doc["ok"] = true;
  doc["guardadas"] = numGuardadas;
  responderJson(200, doc);
}

void rutaApiServidor() {
  JsonDocument entrada;
  if (!leerCuerpoJson(entrada))
    return;
  String host = entrada["host"] | "";
  String puerto = entrada["puerto"] | "";
  String disp = entrada["disp"] | "";
  String puente = entrada["puente"] | "";

  host.trim();
  puerto.trim();
  disp.trim();
  puente.trim();
  while (host.endsWith("/"))
    host.remove(host.length() - 1);
  if (host.length() == 0) {
    responderError(400, "El servidor no puede estar vacio");
    return;
  }
  if (puerto.length() == 0 && host.startsWith("https://"))
    puerto = "443";
  if (colaTelemetria.pendiente() &&
      (host != cfg.host || puerto != cfg.puerto || (disp.length() > 0 && disp != cfg.dispositivo))) {
    responderError(409, "Envía las lecturas guardadas antes de cambiar el servidor o el equipo");
    return;
  }

  cfg.host = host;
  cfg.puerto = puerto;
  if (disp.length() > 0)
    cfg.dispositivo = disp;
  cfg.puente = puente; // Vacio = no consultar el puente del celular
  guardarConfiguracion();
  cerrarClientesHttp();
  Serial.printf("[CONFIG] Nuevo servidor: %s\n", urlBase().c_str());

  JsonDocument doc;
  doc["ok"] = true;
  doc["url"] = urlBase();
  responderJson(200, doc);
}

// Pagina web servida directamente por el ESP32 para transmision directa
// desde el celular
void paginaSensorCelular() {
  enviarCabecerasCors();
  String html = F(
      "<!DOCTYPE html><html lang='es'><head><meta charset='utf-8'>"
      "<meta name='viewport' content='width=device-width,initial-scale=1'>"
      "<title>Puente Celular &rarr; ESP32</title>"
      "<style>"
      "body{background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;"
      "margin:0;padding:20px;text-align:center}"
      ".card{max-width:400px;margin:0 auto;background:#18181b;border:1px solid "
      "#27272a;border-radius:16px;padding:20px;box-shadow:0 10px 25px "
      "rgba(0,0,0,0.5)}"
      "h1{color:#ef4444;font-size:20px;margin-bottom:8px}"
      "p{color:#a1a1aa;font-size:12px;margin-bottom:16px}"
      ".btn{display:block;width:100%;box-sizing:border-box;background:#22c55e;"
      "color:#000;font-weight:700;padding:14px;border:none;border-radius:12px;"
      "cursor:pointer;font-size:15px;margin-top:10px}"
      ".btn-stop{background:#ef4444;color:#fff}"
      ".box{background:#000;border:1px solid "
      "#27272a;border-radius:10px;padding:12px;margin-top:12px;font-family:"
      "monospace;font-size:11px;text-align:left;color:#38bdf8;line-height:1.6}"
      "a{color:#38bdf8;font-size:12px;display:block;margin-top:14px}"
      "</style></head><body><div class='card'>"
      "<h1>&#128241; Transmisor Sensor Celular</h1>"
      "<p>Transmite el GPS, giroscopio y acelerometro de tu smartphone "
      "directamente al ESP32.</p>"
      "<button id='btnTx' class='btn' onclick='toggleTransmision()'>&#9654; "
      "INICIAR TRANSMISION</button>"
      "<div class='box' id='log'>Estado: En espera de inicio...</div>"
      "<a href='/'>&larr; Volver a la configuracion</a>"
      "</div>"
      "<script>"
      "let activo=false,watchId=null,intervalo=null;"
      "let "
      "s={lat:0,lon:0,vel:0,alt:0,rumbo:0,ax:0,ay:0,az:9.8,vib:1.0,pitch:0,"
      "roll:0};"
      "function log(txt){document.getElementById('log').innerHTML=txt;}"
      "async function toggleTransmision(){"
      "  activo=!activo;"
      "  const b=document.getElementById('btnTx');"
      "  if(activo){"
      "    b.textContent='\u25A0 DETENER TRANSMISION'; b.className='btn "
      "btn-stop';"
      "    if(typeof DeviceMotionEvent!=='undefined'&&typeof "
      "DeviceMotionEvent.requestPermission==='function'){"
      "      try{await DeviceMotionEvent.requestPermission();}catch(e){}"
      "    }"
      "    if(typeof DeviceOrientationEvent!=='undefined'&&typeof "
      "DeviceOrientationEvent.requestPermission==='function'){"
      "      try{await DeviceOrientationEvent.requestPermission();}catch(e){}"
      "    }"
      "    window.addEventListener('devicemotion',e=>{"
      "      const a=e.accelerationIncludingGravity||e.acceleration;"
      "      "
      "if(a){s.ax=parseFloat((a.x||0).toFixed(2));s.ay=parseFloat((a.y||0)."
      "toFixed(2));s.az=parseFloat((a.z||0).toFixed(2));"
      "      "
      "s.vib=parseFloat((Math.sqrt(s.ax*s.ax+s.ay*s.ay+s.az*s.az)/"
      "9.81).toFixed(2));}"
      "    });"
      "    window.addEventListener('deviceorientation',e=>{"
      "      if(e.beta!==null) s.pitch=parseFloat(e.beta.toFixed(1));"
      "      if(e.gamma!==null) s.roll=parseFloat(e.gamma.toFixed(1));"
      "      if(e.alpha!==null) s.rumbo=parseFloat(e.alpha.toFixed(1));"
      "    });"
      "    if(navigator.geolocation){"
      "      watchId=navigator.geolocation.watchPosition(p=>{"
      "        s.lat=p.coords.latitude; s.lon=p.coords.longitude;"
      "        "
      "s.vel=p.coords.speed?parseFloat((p.coords.speed*3.6).toFixed(1)):0;"
      "        "
      "s.alt=p.coords.altitude?parseFloat(p.coords.altitude.toFixed(1)):2570;"
      "      },err=>console.warn(err),{enableHighAccuracy:true});"
      "    }"
      "    intervalo=setInterval(enviar,1000);"
      "    log('Transmitiendo sensores cada 1s al ESP32...');"
      "  }else{"
      "    b.textContent='\u25B6 INICIAR TRANSMISION'; b.className='btn';"
      "    if(watchId) navigator.geolocation.clearWatch(watchId);"
      "    if(intervalo) clearInterval(intervalo);"
      "    log('Transmision detenida.');"
      "  }"
      "}"
      "function enviar(){"
      "  fetch('/api/sensor',{"
      "    method:'POST',headers:{'Content-Type':'application/json'},"
      "    "
      "body:JSON.stringify({latitud:s.lat,longitud:s.lon,velocidad:s.vel,"
      "altitud:s.alt,rumbo:s.rumbo,"
      "      "
      "aceleracion_x:s.ax,aceleracion_y:s.ay,aceleracion_z:s.az,vibracion:s."
      "vib,pitch:s.pitch,roll:s.roll})"
      "  }).then(r=>{"
      "    log('GPS: '+s.lat.toFixed(5)+', '+s.lon.toFixed(5)+'<br>'+"
      "        'Pitch: '+s.pitch+'&deg; | Roll: '+s.roll+'&deg;<br>'+"
      "        'Vib: '+s.vib+'G | Envio directo OK');"
      "  }).catch(e=>log('Error envio directo: '+e));"
      "}"
      "</script></body></html>");
  servidor.send(200, "text/html; charset=utf-8", html);
}

// Endpoint directo /api/sensor en el propio ESP32
void rutaApiSensorDirecto() {
  enviarCabecerasCors();
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, servidor.arg("plain"));
  if (err) {
    servidor.send(400, "application/json", "{\"error\":\"JSON invalido\"}");
    return;
  }

  if (doc["latitud"].is<double>() && doc["longitud"].is<double>()) {
    double lat = doc["latitud"];
    double lon = doc["longitud"];
    if (lat != 0.0 && lon != 0.0) {
      telemetria.latitud = lat;
      telemetria.longitud = lon;
    }
  }

  telemetria.velocidad = doc["velocidad"] | telemetria.velocidad;
  telemetria.altitud = doc["altitud"] | telemetria.altitud;
  telemetria.rumbo = doc["rumbo"] | telemetria.rumbo;
  telemetria.vibracion = doc["vibracion"] | telemetria.vibracion;
  telemetria.pitch = doc["pitch"] | telemetria.pitch;
  telemetria.roll = doc["roll"] | telemetria.roll;
  telemetria.acel_x = doc["aceleracion_x"] | telemetria.acel_x;
  telemetria.acel_y = doc["aceleracion_y"] | telemetria.acel_y;
  telemetria.acel_z = doc["aceleracion_z"] | telemetria.acel_z;
  telemetria.fuente_celular_activa = true;
  lecturaCelularLocal = millis();

  servidor.send(
      200, "application/json",
      "{\"estado\":\"ok\",\"mensaje\":\"Sensores recibidos en ESP32\"}");
}

void rutaOpciones() {
  enviarCabecerasCors();
  servidor.send(204);
}

void iniciarPortal() {
  WiFi.softAP(SSID_PORTAL, CLAVE_PORTAL);
  dnsServer.start(PUERTO_DNS, "*", WiFi.softAPIP());

  Serial.printf("[PORTAL] Red de configuracion: '%s' (clave: '%s')\n",
                SSID_PORTAL, CLAVE_PORTAL);
  Serial.printf("[PORTAL] Abre en tu navegador: http://%s\n",
                WiFi.softAPIP().toString().c_str());

  servidor.on("/", HTTP_GET, paginaPortal);
  servidor.on("/api/estado", HTTP_GET, rutaApiEstado);
  servidor.on("/estado", HTTP_GET, rutaApiEstado); // Compatibilidad
  servidor.on("/api/scan", HTTP_GET, rutaApiScan);
  servidor.on("/api/wifi/guardadas", HTTP_GET, rutaApiGuardadas);
  servidor.on("/api/wifi/conectar", HTTP_POST, rutaApiConectar);
  servidor.on("/api/wifi/guardar", HTTP_POST, rutaApiGuardarRed);
  servidor.on("/api/wifi/olvidar", HTTP_POST, rutaApiOlvidar);
  servidor.on("/api/servidor", HTTP_POST, rutaApiServidor);
  servidor.on("/sensor", HTTP_GET, paginaSensorCelular);
  servidor.on("/api/sensor", HTTP_POST, rutaApiSensorDirecto);
  servidor.on("/api/sensor", HTTP_OPTIONS, rutaOpciones);

  // Portal cautivo: cualquier otra URL redirige al panel
  servidor.onNotFound([]() {
    String host = servidor.hostHeader();
    String ipAp = WiFi.softAPIP().toString();
    String ipSta = WiFi.localIP().toString();
    if (host != ipAp && host != ipSta) {
      servidor.sendHeader("Location", String("http://") + ipAp + "/", true);
      servidor.send(302, "text/plain", "");
      return;
    }
    servidor.send(404, "text/plain", "No encontrado");
  });

  servidor.begin();
}

// =============================================================================
//  CREDENCIAL USB Y HTTP AUTENTICADO
// =============================================================================
void revisarCredencialUsb() {
  static String linea;
  static bool desbordado = false;
  while (Serial.available()) {
    const char caracter = static_cast<char>(Serial.read());
    if (caracter == '\r') continue;
    if (caracter != '\n') {
      if (linea.length() < 140) linea += caracter;
      else desbordado = true;
      continue;
    }
    if (!desbordado && linea.startsWith("CLAVE ")) {
      String nueva = linea.substring(6);
      nueva.trim();
      bool valida = nueva.length() >= 32 && nueva.length() <= 128;
      for (size_t i = 0; valida && i < nueva.length(); ++i) {
        const char c = nueva[i];
        valida = isalnum(static_cast<unsigned char>(c)) || c == '-' || c == '_';
      }
      if (valida && esConexionHttps() && cfg.dispositivo.length() > 0) {
        memoria.begin("tracemin", false);
        memoria.putString("key_origin", urlBase());
        memoria.putString("key_device", cfg.dispositivo);
        if (memoria.putString("device_key", nueva) == nueva.length()) {
          origenCredencial = urlBase();
          dispositivoCredencial = cfg.dispositivo;
          claveDispositivo = nueva;
          Serial.println("[CONFIG] Credencial guardada para este equipo y servidor.");
        } else {
          Serial.println("[CONFIG] Error guardando credencial en NVS.");
        }
        memoria.end();
      } else {
        Serial.println("[CONFIG] Revisa la credencial y el servidor HTTPS configurado.");
      }
    }
    linea = "";
    desbordado = false;
  }
}

bool credencialVigente() {
  return claveDispositivo.length() > 0 && origenCredencial == urlBase() &&
         dispositivoCredencial == cfg.dispositivo;
}

bool iniciarHttp(HTTPClient &http, const String &url, bool https) {
  if (!https || !credencialVigente() || time(nullptr) < 1700000000) return false;
  http.setReuse(true);
  http.setConnectTimeout(3500);
  http.setTimeout(3500);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  if (!http.begin(clienteSeguro, url)) return false;
  http.addHeader("User-Agent", "TraceMin-ESP32S3/" FIRMWARE_VERSION);
  http.addHeader("X-Device-Key", claveDispositivo);
  http.addHeader("X-Device-Id", cfg.dispositivo);
  return true;
}

bool publicarLecturas(const String &cuerpo) {
  HTTPClient http;
  if (!iniciarHttp(http, urlBase() + "/api/telemetria", esConexionHttps())) return false;
  http.addHeader("Content-Type", "application/json");
  const int codigo = http.POST(cuerpo);
  JsonDocument confirmacion;
  bool confirmada = false;
  if (codigo > 0) {
    String respuesta = http.getString();
    if (codigo >= 200 && codigo < 300 && !deserializeJson(confirmacion, respuesta)) {
      confirmada = strcmp(confirmacion["estado"] | "", "ok") == 0;
    }
  }
  http.end();
  if (codigo <= 0) cerrarClientesHttp();
  if (!confirmada) Serial.printf("[TELEMETRIA] Envío pendiente, HTTP %d\n", codigo);
  return confirmada;
}


// =============================================================================
//  CONSULTA AL PUENTE CELULAR Y TRANSMISION A LA BASE DE DATOS
// =============================================================================

void consultarYReenviar() {
  if (!credencialVigente()) {
    estadoSistema = "Provisiona la credencial del equipo por USB";
    return;
  }
  const bool conectado = WiFi.status() == WL_CONNECTED && estadoWifi == WF_CONECTADO;
  bool puedeEnviar = conectado && static_cast<int32_t>(millis() - siguienteEnvio) >= 0;
  if (puedeEnviar && colaTelemetria.pendiente()) {
    const String lote = colaTelemetria.leerLote();
    if (lote.length() > 0 && publicarLecturas(lote)) {
      colaTelemetria.confirmarLote();
      paquetesEnviados++;
    } else if (lote.length() > 0) {
      siguienteEnvio = millis() + 10000;
      puedeEnviar = false;
    }
  }
  const bool gpsReciente = neoGpsValido && millis() - neoUltimoFix <= 10000;
  const bool https = esConexionHttps();
  bool puenteReciente = lecturaCelularLocal != 0 && millis() - lecturaCelularLocal <= 15000;
  telemetria.fuente_celular_activa = puenteReciente;
  if (puenteReciente) telemetria.timestamp_origen = "";


  // 1. Consultar el puente de datos del celular en el backend
  if (puedeEnviar && cfg.puente.length() > 0) {
    HTTPClient httpPuente;
    String urlPuente = urlBase() + "/api/puente/gps?id=" + cfg.puente;
    if (iniciarHttp(httpPuente, urlPuente, https)) {
      int codigo = httpPuente.GET();
      if (codigo == 200) {
        String respuesta = httpPuente.getString();
        JsonDocument entrada;
        if (!deserializeJson(entrada, respuesta)) {
          uint32_t edad = entrada["edad_ms"] | 0;
          if (edad <= EDAD_MAXIMA_GPS_MS) {
            double lat = entrada["latitud"] | 0.0;
            double lon = entrada["longitud"] | 0.0;
            if (lat != 0.0 && lon != 0.0) {
              telemetria.latitud = lat;
              telemetria.longitud = lon;
              if (edad <= 15000) {
                puenteReciente = true;
              }
            }
            telemetria.velocidad = entrada["velocidad"] | telemetria.velocidad;
            telemetria.altitud = entrada["altitud"] | telemetria.altitud;
            telemetria.rumbo = entrada["rumbo"] | telemetria.rumbo;
            telemetria.bateria = entrada["bateria"] | telemetria.bateria;
            telemetria.voltaje = entrada["voltaje"] | telemetria.voltaje;

            // Lecturas inerciales del acelerometro y giroscopo del smartphone
            telemetria.pitch = entrada["pitch"] | telemetria.pitch;
            telemetria.roll = entrada["roll"] | telemetria.roll;
            telemetria.vibracion = entrada["vibracion"] | telemetria.vibracion;
            telemetria.acel_x = entrada["aceleracion_x"] | telemetria.acel_x;
            telemetria.acel_y = entrada["aceleracion_y"] | telemetria.acel_y;
            telemetria.acel_z = entrada["aceleracion_z"] | telemetria.acel_z;

            telemetria.timestamp_origen = entrada["timestamp"] | "";
            telemetria.fuente_celular_activa = true;
          }
        }
      } else if (codigo > 0) {
        httpPuente.getString(); // Vaciar el cuerpo para reutilizar conexion
        if (codigo == 404)
          estadoSistema =
              "Esperando celular en /simulador (" + cfg.puente + ")";
      } else {
        cerrarClientesHttp(); // Conexion rota: abrir una nueva la proxima vez
      }
      httpPuente.end();
    }
  }

  esp_task_wdt_reset();

  // 2. Usar GPS NEO-6M fisico SOLO si el celular/simulador no esta enviando ruta activa
  if (gpsReciente && !puenteReciente) {
    telemetria.latitud = neoLat;
    telemetria.longitud = neoLon;
    telemetria.velocidad = neoVel;
  }

  if (!puenteReciente && !gpsReciente) {
    estadoSistema = "Esperando una posición reciente";
    return;
  }

  // 3. Leer distancia del sensor ultrasonico fisico HC-SR04
  float distancia = leerDistanciaUltrasonico();
  telemetria.distancia_cm = distancia;
  if (distancia > 0.0f) {
    telemetria.puerta_abierta = (distancia > 15.0f);
  }

  // 4. Leer temperatura interna real del silicio del ESP32-S3
  telemetria.temperatura = temperatureRead();

  // 5. Construir paquete final de telemetria para la base de datos
  JsonDocument salida;
  salida["dispositivo_id"] = cfg.dispositivo;
  salida["latitud"] = telemetria.latitud;
  salida["longitud"] = telemetria.longitud;
  salida["velocidad"] = telemetria.velocidad;
  salida["altitud"] = telemetria.altitud;
  salida["rumbo"] = telemetria.rumbo;
  salida["temperatura"] = telemetria.temperatura;
  if (puenteReciente) salida["voltaje"] = telemetria.voltaje;
  if (puenteReciente) salida["bateria"] = telemetria.bateria;

  // Sensores inerciales (horizonte artificial e inclinometro)
  salida["vibracion"] = telemetria.vibracion;
  salida["pitch"] = telemetria.pitch;
  salida["roll"] = telemetria.roll;
  salida["aceleracion_x"] = telemetria.acel_x;
  salida["aceleracion_y"] = telemetria.acel_y;
  salida["aceleracion_z"] = telemetria.acel_z;

  // Metadatos de version y red para gestion remota OTA
  salida["firmware_version"] = FIRMWARE_VERSION;
  salida["sketch_md5"] = sketchMd5Actual;

  // Sensores adicionales fisicos (Ultrasonico, estado de puerta y red)
  JsonObject extra = salida["sensores_extra"].to<JsonObject>();
  extra["distancia_cm"] =
      (telemetria.distancia_cm > 0.0f) ? telemetria.distancia_cm : 0.0f;
  extra["puerta_abierta"] = telemetria.puerta_abierta;
  extra["gps_hardware"] = gpsReciente && !puenteReciente;
  extra["puente_celular"] = puenteReciente;
  extra["firmware"] = FIRMWARE_VERSION;
  extra["wifi_ssid"] = WiFi.SSID();
  extra["wifi_rssi"] = (int)WiFi.RSSI();
  extra["ip_local"] = WiFi.localIP().toString();
  extra["uptime_s"] = millis() / 1000;

  struct timeval hora;
  gettimeofday(&hora, nullptr);
  if (hora.tv_sec < 1700000000) {
    estadoSistema = "Esperando hora GNSS o NTP";
    return;
  }
  const int64_t capturaMs = static_cast<int64_t>(hora.tv_sec) * 1000 + hora.tv_usec / 1000;
  if (puenteReciente && telemetria.timestamp_origen.length() > 0) {
    salida["timestamp"] = telemetria.timestamp_origen;
  } else {
    salida["timestamp"] = capturaMs;
  }

  char eventoId[37];
  uint32_t aleatorio[4];
  esp_fill_random(aleatorio, sizeof(aleatorio));
  snprintf(eventoId, sizeof(eventoId), "%08lx-%04lx-%04lx-%04lx-%04lx%08lx",
           (unsigned long)aleatorio[0], (unsigned long)(aleatorio[1] >> 16),
           (unsigned long)((aleatorio[1] & 0xfff) | 0x4000),
           (unsigned long)(((aleatorio[2] >> 16) & 0x3fff) | 0x8000),
           (unsigned long)(aleatorio[2] & 0xffff), (unsigned long)aleatorio[3]);
  salida["evento_id"] = String(eventoId);
  String cuerpo;
  serializeJson(salida, cuerpo);
  if (puedeEnviar && !colaTelemetria.pendiente()) {
    if (publicarLecturas(cuerpo)) {
      paquetesEnviados++;
      estadoSistema = "Transmitiendo OK #" + String(paquetesEnviados);
      return;
    }
    siguienteEnvio = millis() + 10000;
  }

  if (colaTelemetria.guardar(cuerpo)) {
    estadoSistema = "Telemetría pendiente en LittleFS";
  } else {
    estadoSistema = "Lectura sin guardar: cola llena o no disponible";
    Serial.println("[COLA] No se pudo guardar la lectura.");
  }
}


// =============================================================================
//  SETUP Y LOOP PRINCIPAL
// =============================================================================
void setup() {
  // Frecuencia a 160MHz para maxima estabilidad y control termico
  setCpuFrequencyMhz(160);

  Serial.begin(115200);
  delay(1000);

  pinMode(PIN_BOTON_BOOT, INPUT_PULLUP);
  pinMode(PIN_LED_ESTADO, OUTPUT);
  digitalWrite(PIN_LED_ESTADO, LOW);

  iniciarUltrasonico();
  iniciarGPS();

  Serial.println("\n=======================================================");
  Serial.println("  TRACE-MIN - ESP32-S3 Firmware " FIRMWARE_VERSION);
  Serial.println("  Hardware: HC-SR04 (Ultrasonico) + NEO-6M (GPS UART)");
  Serial.println("  Inercial: Puente Celular (Pitch, Roll, Acel, Vib)");
  Serial.println("  Destino : " DEFAULT_HOST " (HTTPS)");
  Serial.println("=======================================================");

  cargarConfiguracion();

  // Calcular MD5 de la particion activa una sola vez y conservar marca en el
  // .bin
  sketchMd5Actual = ESP.getSketchMD5();
  Serial.printf("[OTA] %s | MD5: %s\n", MARCA_BINARIO_OTA,
                sketchMd5Actual.c_str());

  clienteSeguro.setCACert(TRACE_CA);
  clienteSeguro.setHandshakeTimeout(5);
  configTime(0, 0, "time.cloudflare.com", "pool.ntp.org");
  memoria.begin("tracemin", false);
  claveDispositivo = memoria.getString("device_key", "");
  origenCredencial = memoria.getString("key_origin", "");
  dispositivoCredencial = memoria.getString("key_device", "");
  if (colaTelemetria.iniciar(!memoria.getBool("cola_init", false))) {
    memoria.putBool("cola_init", true);
  } else {
    Serial.println("[COLA] LittleFS no disponible.");
  }
  memoria.end();


  WiFi.persistent(false); // Las credenciales las gestiona este firmware
  WiFi.setHostname("tracemin-esp32");
  WiFi.mode(WIFI_AP_STA);
  WiFi.setAutoReconnect(false); // La reconexion la hace gestionarWifi()
  WiFi.setSleep(false);         // Portal y envios mas fluidos
  WiFi.onEvent(alEventoWifi);

  iniciarPortal();

  if (numGuardadas == 0) {
    Serial.println("[AVISO] No hay redes guardadas. Conectate a "
                   "'TRACEMIN-ESP32' y abre http://192.168.4.1");
  }

#if ESP_IDF_VERSION_MAJOR >= 5
  esp_task_wdt_config_t wdt_config = {.timeout_ms = WDT_TIMEOUT_S * 1000,
                                      .idle_core_mask =
                                          (1 << portNUM_PROCESSORS) - 1,
                                      .trigger_panic = true};
  esp_task_wdt_reconfigure(&wdt_config);
  esp_task_wdt_add(NULL);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
  esp_task_wdt_add(NULL);
#endif
  Serial.printf("[WDT] Watchdog configurado a %ds.\n", WDT_TIMEOUT_S);
}

void loop() {
  esp_task_wdt_reset();

  dnsServer.processNextRequest();
  servidor.handleClient();

  // Procesar tramas serie del GPS de hardware
  revisarGPSHardware();

  // Gestor de conexion multi-red (no bloqueante)
  gestionarWifi();

  // Boton BOOT 3 segundos: pausar reconexion automatica 5 min (modo config)
  if (digitalRead(PIN_BOTON_BOOT) == LOW) {
    if (tiempoPresionBoot == 0) {
      tiempoPresionBoot = millis();
    } else if (millis() - tiempoPresionBoot > 3000) {
      Serial.println("[BOOT] Modo configuracion: reconexion automatica en "
                     "pausa por 5 minutos.");
      pausaAuto = true;
      pausaAutoHasta = millis() + PAUSA_BOTON_BOOT_MS;
      WiFi.disconnect(false);
      estadoWifi = WF_INACTIVO;
      for (int i = 0; i < 6; i++) {
        digitalWrite(PIN_LED_ESTADO, HIGH);
        delay(60);
        digitalWrite(PIN_LED_ESTADO, LOW);
        delay(60);
      }
      tiempoPresionBoot = 0;
    }
  } else {
    tiempoPresionBoot = 0;
  }

  // LED: lento = conectado, rapido = conectando/buscando, medio = sin redes
  if (estadoWifi == WF_CONECTADO) {
    parpadearLed(1000);
  } else if (estadoWifi == WF_INTENTANDO || estadoWifi == WF_ESCANEANDO) {
    parpadearLed(150);
  } else {
    parpadearLed(500);
  }

  revisarCredencialUsb();

  // Ciclo de telemetria cada INTERVALO_CONSULTA_MS
  uint32_t ahora = millis();
  const uint32_t intervalo = WiFi.status() == WL_CONNECTED ? INTERVALO_CONSULTA_MS : INTERVALO_SIN_WIFI_MS;
  if (ahora - ultimaConsulta >= intervalo) {
    ultimaConsulta = ahora;
    if (configuracionCompleta()) {
      consultarYReenviar();
    }
  }

  delay(5); // Ceder tiempo a tareas de FreeRTOS
}
