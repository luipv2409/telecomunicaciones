#pragma once

#include <ArduinoJson.h>
#include <LittleFS.h>
#include <algorithm>

class ColaTelemetria {
public:
  bool iniciar(bool primeraVez) {
    disponible = LittleFS.begin(primeraVez);
    if (!disponible) return false;
    capacidad = std::min<size_t>(LittleFS.totalBytes() / 2, 4 * 1024 * 1024);

    File archivo = LittleFS.open(ruta, FILE_READ);
    if (!archivo || archivo.size() == 0) return true;
    archivo.seek(archivo.size() - 1);
    const bool lineaIncompleta = archivo.read() != '\n';
    archivo.close();
    if (lineaIncompleta) {
      File reparacion = LittleFS.open(ruta, FILE_APPEND);
      if (reparacion) reparacion.write('\n');
    }
    return true;
  }

  bool guardar(const String &lectura) {
    if (!disponible || lectura.length() > 2048) return false;
    File archivo = LittleFS.open(ruta, FILE_APPEND);
    if (!archivo || archivo.size() + lectura.length() + 1 > capacidad) return false;
    const String linea = lectura + '\n';
    return archivo.print(linea) == linea.length();
  }

  String leerLote() {
    if (!disponible) return "";
    File archivo = LittleFS.open(ruta, FILE_READ);
    if (!archivo || !archivo.seek(cursor)) return "";
    String lote = "{\"lote\":[";
    uint8_t cantidad = 0;
    while (archivo.available() && cantidad < 16) {
      String linea = archivo.readStringUntil('\n');
      JsonDocument verificacion;
      if (linea.length() > 2048 || deserializeJson(verificacion, linea) ||
          !verificacion["evento_id"].is<const char *>()) continue;
      if (cantidad++) lote += ',';
      lote += linea;
    }
    cursorSiguiente = archivo.position();
    archivo.close();
    if (cantidad == 0) {
      confirmarLote();
      return "";
    }
    return lote + "]}";
  }

  void confirmarLote() {
    cursor = cursorSiguiente;
    File archivo = LittleFS.open(ruta, FILE_READ);
    if (!archivo || cursor < archivo.size()) return;
    archivo.close();
    if (LittleFS.remove(ruta)) cursor = 0;
  }

  bool pendiente() const {
    return disponible && LittleFS.exists(ruta);
  }

private:
  static constexpr const char *ruta = "/trace-telemetria.ndjson";
  size_t capacidad = 0;
  size_t cursor = 0;
  size_t cursorSiguiente = 0;
  bool disponible = false;
};
