<#
.SYNOPSIS
  Deploy directo de Viaticos al VPS por SSH (sin pasos manuales en el servidor).

.DESCRIPTION
  1. Verifica localmente que el arbol este limpio y que HEAD este subido a origin/<Branch>
     (con -Push lo sube por ti).
  2. En el VPS: respalda la base SQLite, hace `git pull --ff-only`, actualiza dependencias,
     reinicia el servicio systemd y comprueba que la API responda.
  Si algo falla en el servidor, se detiene y muestra los logs (la BD respaldada queda intacta).

.EXAMPLE
  .\deploy.ps1 -Server mi-vps
  .\deploy.ps1 -Server mi-vps -Push
  $env:VIATICOS_VPS_HOST = "mi-vps"; .\deploy.ps1

  -Server acepta un alias de ~/.ssh/config o usuario@host.
#>
[CmdletBinding()]
param(
  [string]$Server  = $env:VIATICOS_VPS_HOST,
  [string]$AppDir  = "/var/www/viaticos",
  [string]$Service = "viaticos",
  [int]   $Port    = 8001,
  [string]$Branch  = "main",
  [switch]$Push,
  [switch]$Force,
  # Argumentos extra para ssh, p.ej. -SshArgs "-o","HostName=otro.dominio.cl"
  [string[]]$SshArgs = @()
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not $Server) {
  throw "Indica el servidor: -Server <alias|usuario@host> (o define la variable de entorno VIATICOS_VPS_HOST)."
}

function Git-Out {
  param([string[]]$GitArgs)
  # En PowerShell 5.1 el stderr informativo de git (p.ej. "From https://...") se vuelve error con 'Stop'.
  $ErrorActionPreference = "Continue"
  $o = & git @GitArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "git $($GitArgs -join ' ') fallo: $o" }
  ($o | Out-String).Trim()
}

# ── 1. Comprobaciones locales ────────────────────────────────────────────────
$current = Git-Out @("rev-parse", "--abbrev-ref", "HEAD")
if ($current -ne $Branch) { throw "Estas en '$current'; el deploy se hace desde '$Branch'." }

$dirty = Git-Out @("status", "--porcelain", "--untracked-files=no")
if ($dirty) { throw "Hay cambios sin commit. Haz commit antes de desplegar:`n$dirty" }

Git-Out @("fetch", "origin", $Branch) | Out-Null
$ahead = [int](Git-Out @("rev-list", "--count", "origin/$Branch..HEAD"))
if ($ahead -gt 0) {
  if (-not $Push) { throw "Hay $ahead commit(s) sin subir a origin/$Branch. Usa -Push o haz git push primero." }
  Write-Host "Subiendo $ahead commit(s) a origin/$Branch..." -ForegroundColor Cyan
  Git-Out @("push", "origin", $Branch) | Out-Null
}
$behind = [int](Git-Out @("rev-list", "--count", "HEAD..origin/$Branch"))
if ($behind -gt 0) { throw "Tu rama esta $behind commit(s) detras de origin/$Branch. Haz git pull antes." }

$sha  = Git-Out @("rev-parse", "--short", "HEAD")
$msg  = Git-Out @("log", "-1", "--format=%s")
Write-Host "Desplegar $sha  '$msg'  ->  $Server`:$AppDir" -ForegroundColor Green
if (-not $Force) {
  $ans = Read-Host "Continuar? (s/N)"
  if ($ans -notmatch '^(s|si|y|yes)$') { Write-Host "Cancelado."; return }
}

# ── 2. Script remoto (solo ASCII; se envia en base64 para evitar problemas de CRLF) ──
$remote = @'
set -euo pipefail
APP_DIR="__APP_DIR__"; SERVICE="__SERVICE__"; PORT="__PORT__"; BRANCH="__BRANCH__"
DB="$APP_DIR/backend/viaticos.db"
BACKUP_DIR="$HOME/viaticos_backups"

if [ "$(id -u)" -eq 0 ]; then AS="runuser -u www-data --"; SUDO=""; else AS="sudo -u www-data"; SUDO="sudo"; fi

cd "$APP_DIR"

echo "==> Respaldo de la base de datos"
mkdir -p "$BACKUP_DIR"
if [ -f "$DB" ]; then
  python3 - "$DB" "$BACKUP_DIR/viaticos_$(date +%Y%m%d_%H%M%S).db" <<'PY'
import sqlite3, sys
src = sqlite3.connect(sys.argv[1]); dst = sqlite3.connect(sys.argv[2])
src.backup(dst); dst.close(); src.close()
PY
  ls -1t "$BACKUP_DIR" | tail -n +21 | while read -r f; do rm -f "$BACKUP_DIR/$f"; done
  echo "    ok (se conservan los ultimos 20)"
else
  echo "    sin BD previa, se omite"
fi

echo "==> Actualizando codigo ($BRANCH)"
OLD=$($AS git rev-parse --short HEAD)
$AS git fetch origin "$BRANCH"
$AS git pull --ff-only origin "$BRANCH"
NEW=$($AS git rev-parse --short HEAD)
echo "    $OLD -> $NEW"

echo "==> Dependencias"
$AS "$APP_DIR/backend/venv/bin/pip" install -r "$APP_DIR/backend/requirements.txt" --quiet

echo "==> Reiniciando $SERVICE"
$SUDO systemctl restart "$SERVICE"

echo "==> Verificando API"
for i in $(seq 1 15); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/openapi.json"; then
    echo "    API respondiendo en el puerto $PORT"
    echo "DEPLOY OK: $NEW"
    exit 0
  fi
  sleep 1
done

echo "!! La API no respondio tras reiniciar. Ultimos logs:"
$SUDO journalctl -u "$SERVICE" -n 40 --no-pager || true
echo "Para volver atras: cd $APP_DIR && git reset --hard $OLD && systemctl restart $SERVICE"
echo "Respaldos de BD en: $BACKUP_DIR"
exit 1
'@

$remote = $remote.Replace("__APP_DIR__", $AppDir).Replace("__SERVICE__", $Service).Replace("__PORT__", "$Port").Replace("__BRANCH__", $Branch)
$remote = $remote -replace "`r", ""
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))

Write-Host "Conectando a $Server..." -ForegroundColor Cyan
& ssh @SshArgs $Server "echo $b64 | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw "El deploy fallo (codigo $LASTEXITCODE). Revisa la salida de arriba." }

Write-Host "Deploy completado: $sha" -ForegroundColor Green
