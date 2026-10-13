# Локальная разработка и проверка в браузере: на ПК и со смартфона по Wi-Fi (LAN). Запускается из start-dev.cmd.
#   1. Docker: только БД (docker compose up -d db)
#   2. Миграции Alembic (и демо-данные с флагом -Seed)
#   3. Backend: uvicorn --reload на 0.0.0.0:8000 из backend\.venv (отдельное окно)
#   4. Frontend: Vite на 0.0.0.0:5173 (отдельное окно)
#   5. Определяет IPv4 в Wi-Fi/LAN и печатает ссылки для ПК и телефона (+ QR-код)
# ADMIN_BASE_URL подставляется на лету (http://<LAN_IP>:5173): ссылки входа и приглашений открываются с телефона.
# .env не меняется. Файл сохранён в UTF-8 с BOM — иначе Windows PowerShell 5.1 портит кириллицу.
#
# Параметры:
#   -Seed          накатить демо-данные (СТО nomad-auto и демо-СТО test-sto с профилем demo и чатом-заглушкой для лендинга; идемпотентно)
#   -DryRun        только показать, что будет сделано (IP, порты, ссылки), ничего не запуская
#   -LanIp <ip>    указать адрес вручную, если автоопределение выбрало не тот адаптер
#   -BackendPort / -FrontendPort   порты (по умолчанию 8000 и 5173)

param(
    [switch]$Seed,
    [switch]$DryRun,
    [string]$LanIp = "",
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 5173
)

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$NodeDir = "C:\node-v24.16.0-win-x64"
$Root = $PSScriptRoot
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

function Step($msg) { Write-Host "`n▶ $msg" -ForegroundColor Cyan }
function Info($msg) { Write-Host "  $msg" }
function Warn($msg) { Write-Host "  ⚠ $msg" -ForegroundColor Yellow }
function Fail($msg) {
    Write-Host "`n✖ $msg" -ForegroundColor Red
    exit 1
}

# --- .env: значения, нужные скрипту (остальное backend прочитает сам) ---
function Get-DotEnv {
    $map = @{}
    $path = Join-Path $Root ".env"
    if (Test-Path $path) {
        foreach ($line in Get-Content $path -Encoding UTF8) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
                $map[$Matches[1]] = $Matches[2].Trim('"').Trim("'")
            }
        }
    }
    return $map
}

# --- IPv4 в локальной сети: физический адаптер со шлюзом, Wi-Fi предпочтительнее; виртуальные (WSL, Docker, VPN) отсекаются ---
function Get-LanAddress {
    $virtual = 'vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|Loopback|Bluetooth|TAP-|Tailscale|ZeroTier|Npcap|Pseudo|VPN'
    $configs = @()
    try {
        $configs = @(Get-NetIPConfiguration -ErrorAction Stop | Where-Object { $_.IPv4Address -and $_.NetAdapter.Status -eq 'Up' })
    } catch {}
    $candidates = @()
    foreach ($c in $configs) {
        $ip = $c.IPv4Address[0].IPAddress
        if ($ip -like '169.254.*' -or $ip -like '127.*') { continue }
        $score = 0
        if ($c.IPv4DefaultGateway) { $score += 10 }
        if (($c.NetAdapter.PhysicalMediaType -match '802\.11') -or ($c.InterfaceAlias -match 'Wi-?Fi|WLAN|Wireless|Беспровод')) { $score += 5 }
        if (($c.InterfaceAlias -match $virtual) -or ($c.InterfaceDescription -match $virtual)) { $score -= 20 }
        $candidates += [pscustomobject]@{ Ip = $ip; Alias = $c.InterfaceAlias; Score = $score }
    }
    $best = $candidates | Sort-Object Score -Descending | Select-Object -First 1
    if ($best -and $best.Score -ge 0) { return $best }
    return $null
}

function Get-PortOwner([int]$port) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) { return $null }
    $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    return [pscustomobject]@{ Pid = $conn.OwningProcess; Name = $(if ($proc) { $proc.ProcessName } else { "?" }) }
}

function Wait-Http([string]$url, [int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $res = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
            if ($res.StatusCode -eq 200) { return $true }
        } catch {}
        Start-Sleep -Milliseconds 700
    }
    return $false
}

# Отдельное окно консоли со своим логом. -EncodedCommand: без возни с кавычками в путях и значениях
function Start-DevWindow([string]$title, [string]$workDir, [string]$command) {
    $inner = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; `$Host.UI.RawUI.WindowTitle = '$title'; Set-Location '$workDir'; $command"
    $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($inner))
    return Start-Process powershell.exe -PassThru -ArgumentList @("-NoProfile", "-NoExit", "-ExecutionPolicy", "Bypass", "-EncodedCommand", $encoded)
}

Set-Location $Root
$dotenv = Get-DotEnv

# --- Адрес в локальной сети ---
$lan = $null
if ($LanIp) {
    $lan = [pscustomobject]@{ Ip = $LanIp; Alias = "(задан вручную)"; Score = 99 }
} else {
    $lan = Get-LanAddress
}
$host_ = if ($lan) { $lan.Ip } else { "localhost" }
$pcUrl = "http://localhost:$FrontendPort"
$phoneUrl = if ($lan) { "http://$($lan.Ip):$FrontendPort" } else { $null }
$adminBase = "http://${host_}:$FrontendPort"

if ($DryRun) {
    Step "DryRun: ничего не запускаю"
    Info "Адрес в LAN:      $(if ($lan) { "$($lan.Ip)  (адаптер: $($lan.Alias))" } else { 'не найден' })"
    Info "Для проверки на ПК:        $pcUrl"
    Info "Для проверки с телефона:   $(if ($phoneUrl) { $phoneUrl } else { 'LAN-адрес не определён — укажите -LanIp' })"
    Info "Backend:          http://0.0.0.0:$BackendPort  (uvicorn --reload, $VenvPython)"
    Info "Frontend:         http://0.0.0.0:$FrontendPort  (vite --host 0.0.0.0)"
    Info "ADMIN_BASE_URL:   $adminBase  (только для процесса backend, .env не меняется)"
    Info "БД:               docker compose up -d db; порт хоста возьмётся из 'docker compose port db 5432'"
    Info "Миграции:         alembic upgrade head$(if ($Seed) { ' + сид демо-данных' } else { '' })"
    exit 0
}

# --- Окружение ---
if ((Test-Path $NodeDir) -and (($env:PATH -split ";") -notcontains $NodeDir)) {
    $env:PATH = "$NodeDir;$env:PATH"
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Fail "Node.js не найден. Ожидается в $NodeDir (или в PATH)."
}
if (-not (Test-Path $VenvPython)) {
    Fail "Не найдено виртуальное окружение backend ($VenvPython). Создайте его: cd backend; python -m venv .venv; .venv\Scripts\pip install -r requirements-dev.txt"
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail "Docker не найден. Установите Docker Desktop и запустите скрипт снова."
}
docker info 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Fail "Docker не отвечает. Запустите Docker Desktop, дождитесь статуса «Engine running» и запустите скрипт снова."
}

# --- Порты ---
Step "Проверяю порты $BackendPort и $FrontendPort…"
$owner = Get-PortOwner $BackendPort
if ($owner) {
    $dockerBackend = docker compose ps -q backend 2>$null
    if ($dockerBackend) {
        Info "Порт $BackendPort занят backend-контейнером Docker (от run-mobile-test) — останавливаю его: ему на смену идёт uvicorn --reload"
        docker compose stop backend | Out-Null
        Start-Sleep -Seconds 2
        $owner = Get-PortOwner $BackendPort
    }
}
if ($owner) {
    Fail "Порт $BackendPort занят процессом $($owner.Name) (PID $($owner.Pid)). Закройте его или запустите скрипт с другим -BackendPort."
}
$owner = Get-PortOwner $FrontendPort
if ($owner) {
    Fail "Порт $FrontendPort занят процессом $($owner.Name) (PID $($owner.Pid)). Закройте старый dev-сервер и запустите скрипт снова."
}

# --- База данных ---
Step "Docker: поднимаю БД (docker compose up -d db)…"
docker compose up -d db
if ($LASTEXITCODE -ne 0) { Fail "docker compose up завершился с ошибкой (см. вывод выше)." }

$dbUser = if ($dotenv["POSTGRES_USER"]) { $dotenv["POSTGRES_USER"] } else { "autoslot" }
$dbPassword = if ($dotenv["POSTGRES_PASSWORD"]) { $dotenv["POSTGRES_PASSWORD"] } else { "autoslot" }
$dbName = if ($dotenv["POSTGRES_DB"]) { $dotenv["POSTGRES_DB"] } else { "autoslot" }

Step "Жду готовности БД…"
$ready = $false
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline) {
    docker compose exec -T db pg_isready -U $dbUser -d $dbName 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
}
if (-not $ready) { Fail "БД не ответила за 60 с. Проверьте: docker compose logs db" }

# Порт БД на хосте задаёт docker-compose.override.yml (у вас 15433), поэтому спрашиваем у Docker, а не угадываем
$mapping = (docker compose port db 5432 2>$null | Select-Object -First 1)
if (-not $mapping -or $mapping -notmatch ':(\d+)\s*$') {
    Fail "Не удалось определить порт БД на хосте (docker compose port db 5432). Проверьте docker-compose.yml / override."
}
$dbPort = $Matches[1]
Info "БД готова: localhost:$dbPort"

# --- Окружение процессов backend (наследуется дочерними окнами; .env не трогаем) ---
$env:DATABASE_URL = "postgresql+asyncpg://$([Uri]::EscapeDataString($dbUser)):$([Uri]::EscapeDataString($dbPassword))@localhost:$dbPort/$dbName"
$env:ADMIN_BASE_URL = $adminBase
$origins = @("http://localhost:$FrontendPort", "http://127.0.0.1:$FrontendPort")
if ($lan) { $origins += "http://$($lan.Ip):$FrontendPort" }
$env:CORS_ORIGINS = "[" + (($origins | ForEach-Object { '"' + $_ + '"' }) -join ",") + "]"
$env:PYTHONPATH = $BackendDir
# Публичный вход в демо-кабинеты с лендинга (кнопки «Войти в демо-кабинет»): только локально; на проде включается в .env осознанно
$env:DEMO_LOGIN_ENABLED = "true"

# --- Миграции и сид ---
Step "Миграции (alembic upgrade head)…"
Push-Location $BackendDir
& $VenvPython -m alembic upgrade head
$rc = $LASTEXITCODE
Pop-Location
if ($rc -ne 0) { Fail "Миграции не накатились (см. вывод выше)." }

if ($Seed) {
    Step "Демо-данные (python -m app.scripts.seed)…"
    & $VenvPython -m app.scripts.seed
    if ($LASTEXITCODE -ne 0) { Fail "Сид завершился с ошибкой (см. вывод выше)." }
    # Демо-СТО для кнопок лендинга (/b/test-sto; slug задан в frontend/src/components/landing/config.ts)
    # profile demo: посты, услуги и график для живой записи; --chat-id: чат-заглушка (без привязанного Telegram виджет закрыт,
    # «Онлайн-запись временно недоступна»). Уже созданной станции чат только дозаполняется, данные не пересоздаются.
    & $VenvPython -m app.scripts.seed --slug test-sto --name "Демо СТО" --profile demo --chat-id 900000002
    if ($LASTEXITCODE -ne 0) { Fail "Сид завершился с ошибкой (см. вывод выше)." }
}

# --- Frontend: зависимости ---
if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
    Step "Устанавливаю зависимости фронтенда (npm install)…"
    Push-Location $FrontendDir
    npm.cmd install
    $rc = $LASTEXITCODE
    Pop-Location
    if ($rc -ne 0) { Fail "npm install завершился с ошибкой." }
}

# --- Запуск серверов ---
# backend запускается из корня репозитория: pydantic читает .env относительно текущей папки
Step "Запускаю backend (uvicorn --reload, 0.0.0.0:$BackendPort)…"
$backendProc = Start-DevWindow "AutoSlot backend :$BackendPort" $Root "& '$VenvPython' -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $BackendPort --reload --reload-dir backend\app"

Step "Запускаю frontend (vite --host 0.0.0.0, порт $FrontendPort)…"
$frontendProc = Start-DevWindow "AutoSlot frontend :$FrontendPort" $FrontendDir "npm.cmd run dev -- --host 0.0.0.0 --port $FrontendPort --strictPort"

Step "Жду готовности серверов…"
if (-not (Wait-Http "http://127.0.0.1:$BackendPort/health" 90)) {
    Fail "Backend не ответил за 90 с. Смотрите его окно «AutoSlot backend»."
}
Info "backend готов"
if (-not (Wait-Http "http://127.0.0.1:$FrontendPort/" 90)) {
    Fail "Frontend не ответил за 90 с. Смотрите его окно «AutoSlot frontend»."
}
Info "frontend готов"
# Через /api Vite проксирует запросы на backend — убеждаемся, что цепочка телефон → vite → backend собрана
if (-not (Wait-Http "http://127.0.0.1:$FrontendPort/api/v1/public-config" 15)) {
    Warn "Прокси /api на backend ответил не 200 — страницы откроются, но запросы к API могут падать."
}

# --- Итог ---
Write-Host ""
Write-Host "════════════════════════════════════════════════════════════" -ForegroundColor Green
Write-Host "  AutoSlot запущен" -ForegroundColor Green
Write-Host "════════════════════════════════════════════════════════════" -ForegroundColor Green
Write-Host "  Для проверки на ПК:                 $pcUrl" -ForegroundColor White
if ($phoneUrl) {
    Write-Host "  Для проверки с телефона (один Wi-Fi): $phoneUrl" -ForegroundColor White
} else {
    Warn "LAN-адрес не найден: телефон не откроет страницу. Подключитесь к Wi-Fi или запустите с -LanIp <адрес>."
}
Write-Host "  Суперадминка:                       $pcUrl/superadmin" -ForegroundColor Gray
Write-Host "  Swagger API:                        http://localhost:$BackendPort/docs" -ForegroundColor Gray
Write-Host ""

if ($phoneUrl) {
    try {
        Push-Location $FrontendDir
        node -e "require('qrcode-terminal').generate(process.argv[1], { small: true })" $phoneUrl
    } catch {} finally { Pop-Location }

    if (-not $dotenv["SUPERADMIN_API_KEY"]) {
        Warn "В .env нет SUPERADMIN_API_KEY: известный dev-ключ работает только при ADMIN_BASE_URL на localhost, а сейчас там LAN-адрес. Задайте ключ в .env."
    }
    try {
        $netProfile = Get-NetConnectionProfile -InterfaceAlias $lan.Alias -ErrorAction Stop
        if ($netProfile.NetworkCategory -eq "Public") {
            Warn "Сеть «$($netProfile.Name)» имеет профиль «Общедоступная»: Windows блокирует входящие подключения. Переключите на «Частная»: Параметры → Сеть и Интернет → Wi-Fi → свойства сети."
        }
    } catch {}
    Write-Host "  Телефон не открывает страницу? Windows Firewall:" -ForegroundColor Yellow
    Write-Host "    • при первом запуске разрешите node.exe и python.exe в «Частных сетях» (окно Windows);" -ForegroundColor Yellow
    Write-Host "    • или один раз в PowerShell от администратора:" -ForegroundColor Yellow
    Write-Host "      New-NetFirewallRule -DisplayName 'AutoSlot dev' -Direction Inbound -Protocol TCP -LocalPort $FrontendPort,$BackendPort -Action Allow -Profile Private" -ForegroundColor Yellow
    Write-Host ""
}

Write-Host "  Код меняется на лету (backend --reload, Vite HMR). БД остаётся в Docker." -ForegroundColor Gray
Write-Host "  Нажмите Enter, чтобы остановить backend и frontend…" -ForegroundColor Gray
[void][Console]::ReadLine()

Step "Останавливаю серверы…"
foreach ($p in @($backendProc, $frontendProc)) {
    if ($p -and -not $p.HasExited) { taskkill /PID $p.Id /T /F | Out-Null }
}
Info "Готово. БД продолжает работать (остановить: docker compose stop db)."
exit 0
