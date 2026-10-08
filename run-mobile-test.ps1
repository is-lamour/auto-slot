# Локальное тестирование со смартфона «в один клик». Запускается из run-mobile-test.cmd.
#   1. Docker: db + backend со свежей сборкой образа
#   2. Миграции Alembic и демо-данные (СТО nomad-auto)
#   3. Сборка фронтенда + vite preview + туннель Cloudflare с QR-кодом
# Файл сохранён в UTF-8 с BOM — иначе Windows PowerShell 5.1 портит кириллицу.

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$NodeDir = "C:\node-v24.16.0-win-x64"
$HealthUrl = "http://127.0.0.1:8000/health"

function Step($msg) { Write-Host "`n▶ $msg" -ForegroundColor Cyan }
function Fail($msg) {
    Write-Host "`n✖ $msg" -ForegroundColor Red
    exit 1
}

Set-Location $PSScriptRoot

# --- Окружение ---
if ((Test-Path $NodeDir) -and (($env:PATH -split ";") -notcontains $NodeDir)) {
    $env:PATH = "$NodeDir;$env:PATH"
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Fail "Node.js не найден. Ожидается в $NodeDir (или в PATH)."
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail "Docker не найден. Установите Docker Desktop и запустите скрипт снова."
}
docker info 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Fail "Docker не отвечает. Запустите Docker Desktop, дождитесь статуса «Engine running» и запустите скрипт снова."
}

# --- Backend ---
Step "Docker: поднимаю db и backend (docker compose up -d --build)…"
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Fail "docker compose up завершился с ошибкой (см. вывод выше)." }

Step "Жду готовности backend ($HealthUrl)…"
$ready = $false
$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
    try {
        $res = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 3
        if ($res.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
    Start-Sleep -Seconds 1
}
if (-not $ready) {
    docker compose logs --tail 40 backend
    Fail "Backend не ответил за 90 с. Последние строки его лога — выше."
}
Write-Host "  backend готов"

Step "Миграции (alembic upgrade head)…"
docker compose exec -T backend alembic upgrade head
if ($LASTEXITCODE -ne 0) { Fail "Миграции не накатились (см. вывод выше)." }

Step "Демо-данные (python -m app.scripts.seed)…"
docker compose exec -T backend python -m app.scripts.seed
if ($LASTEXITCODE -ne 0) { Fail "Сид завершился с ошибкой (см. вывод выше)." }

# --- Фронтенд и туннель ---
Set-Location (Join-Path $PSScriptRoot "frontend")
if (-not (Test-Path "node_modules")) {
    Step "Устанавливаю зависимости фронтенда (npm install)…"
    npm.cmd install
    if ($LASTEXITCODE -ne 0) { Fail "npm install завершился с ошибкой." }
}

Step "Запускаю мобильный туннель (npm run mobile:tunnel:docker)…"
npm.cmd run mobile:tunnel:docker
exit $LASTEXITCODE
