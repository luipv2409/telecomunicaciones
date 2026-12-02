# ==========================================
# TRACE-MIN - Script de Despliegue en 1 Clic
# ==========================================
# Sube tus cambios a GitHub y actualiza japon-server automáticamente

Write-Host "🚀 [1/3] Subiendo cambios a GitHub..." -ForegroundColor Cyan
git push origin main
if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ Error al hacer git push. Verifica tu conexión a internet o tus credenciales de GitHub." -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host "`n📥 [2/3] Descargando cambios en japon-server..." -ForegroundColor Cyan
ssh -o BatchMode=yes eliot@japon-server "cd /home/eliot/teleco && git pull --ff-only origin main"
if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ Error en japon-server al hacer git pull." -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host "`n🔨 [3/3] Reconstruyendo contenedores Docker..." -ForegroundColor Cyan
ssh -o BatchMode=yes eliot@japon-server "cd /home/eliot/teleco && docker compose config --quiet && docker compose build backend frontend && docker compose up -d --no-deps backend frontend && curl --fail --silent --retry 12 --retry-delay 2 --retry-all-errors http://127.0.0.1:8080/api/ready"
if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ El despliegue no superó la comprobación de disponibilidad." -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host "`n✅ ¡Despliegue exitoso!" -ForegroundColor Green
Write-Host "🌐 Accede en: https://trace.cybersec7.xyz" -ForegroundColor Yellow
