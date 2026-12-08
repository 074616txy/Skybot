<#
.SYNOPSIS
    Skybot v1 一键启动脚本（同时起 FastAPI 后端与 React/Vite 前端）。
.PARAMETER SinglePort
    仅启动 8000 后端并托管已构建的 app/web/dist（同源访问 http://127.0.0.1:8000/ui）。
.PARAMETER Build
    启动前强制重新构建前端（app/web -> npm run build）。
.PARAMETER BackendPort
    后端 FastAPI 监听端口，默认 8000。
.PARAMETER FrontendPort
    开发模式下前端 Vite 监听端口，默认 5173。
.PARAMETER NoBrowser
    启动就绪后不自动打开浏览器。
#>
param(
    [switch]$SinglePort,
    [switch]$Build,
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 5173,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = Join-Path $Root '.venv\Scripts\python.exe'
$EnvFile = Join-Path $Root '.env'
$WebDir = Join-Path $Root 'app\web'
$DistIndex = Join-Path $WebDir 'dist\index.html'

if (-not (Test-Path $PythonExe)) {
    Write-Host "[错误] 未找到虚拟环境 Python：$PythonExe" -ForegroundColor Red
    Write-Host "请先在项目根目录创建 .venv 并安装依赖：python -m venv .venv ; .\.venv\Scripts\pip install -r requirements.txt"
    exit 1
}

if (-not (Test-Path $EnvFile)) {
    Write-Host "[提示] 未检测到 .env 文件，请先参考 README.md 在项目根目录配置模型密钥后再开始对话。" -ForegroundColor Yellow
}

$NeedBuild = $Build -or ($SinglePort -and -not (Test-Path $DistIndex))
if ($NeedBuild) {
    if (-not (Test-Path (Join-Path $WebDir 'node_modules'))) {
        Write-Host "[前端] 正在安装 npm 依赖..." -ForegroundColor Cyan
        Push-Location $WebDir
        try {
            cmd.exe /c "npm install"
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        } finally {
            Pop-Location
        }
    }
    Write-Host "[前端] 正在构建生产包 (app/web/dist)..." -ForegroundColor Cyan
    Push-Location $WebDir
    try {
        cmd.exe /c "npm run build"
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }
}

$BackendProc = $null
$FrontendProc = $null

function Stop-ProcTree {
    param([System.Diagnostics.Process]$Proc)
    if ($null -eq $Proc) { return }
    try {
        if (-not $Proc.HasExited) {
            cmd.exe /c "taskkill /PID $($Proc.Id) /T /F >nul 2>nul"
        }
    } catch {}
}

try {
    Write-Host "[后端] 正在启动 FastAPI (http://127.0.0.1:$BackendPort)..." -ForegroundColor Green
    $BackendArgs = @(
        '-m', 'uvicorn', 'app.main:app',
        '--host', '127.0.0.1',
        '--port', "$BackendPort",
        '--reload'
    )
    $BackendProc = Start-Process -FilePath $PythonExe -ArgumentList $BackendArgs -WorkingDirectory $Root -NoNewWindow -PassThru

    $BackendReady = $false
    for ($i = 0; $i -lt 80; $i++) {
        if ($BackendProc.HasExited) {
            throw "后端进程提前退出（退出码 $($BackendProc.ExitCode)），请检查端口 $BackendPort 是否已被占用。"
        }
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:$BackendPort/" -TimeoutSec 2
            if ($health.message) {
                $BackendReady = $true
                break
            }
        } catch {}
        Start-Sleep -Milliseconds 300
    }
    if (-not $BackendReady) {
        throw "后端探活超时：http://127.0.0.1:$BackendPort/ 未就绪。"
    }

    if (-not $SinglePort) {
        if (-not (Test-Path (Join-Path $WebDir 'node_modules'))) {
            Write-Host "[前端] 首次启动，正在安装 npm 依赖..." -ForegroundColor Cyan
            Push-Location $WebDir
            try {
                cmd.exe /c "npm install"
                if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            } finally {
                Pop-Location
            }
        }
        Write-Host "[前端] 正在启动 Vite 开发服务器 (http://127.0.0.1:$FrontendPort/ui/static/)..." -ForegroundColor Cyan
        $FrontendProc = Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', "npm run dev -- --port $FrontendPort --host 127.0.0.1") -WorkingDirectory $WebDir -NoNewWindow -PassThru
        for ($i = 0; $i -lt 40; $i++) {
            if ($FrontendProc.HasExited) {
                Write-Host "[警告] 前端开发服务器提前退出，仍可访问后端托管页面 http://127.0.0.1:$BackendPort/ui" -ForegroundColor Yellow
                break
            }
            $client = New-Object System.Net.Sockets.TcpClient
            try {
                $client.Connect('127.0.0.1', $FrontendPort)
                $client.Close()
                break
            } catch {
                $client.Dispose()
                Start-Sleep -Milliseconds 250
            }
        }
    }

    $OpenUrl = if ($SinglePort) {
        "http://127.0.0.1:$BackendPort/ui"
    } else {
        "http://127.0.0.1:$FrontendPort/ui/static/"
    }

    Write-Host ""
    Write-Host "================ Skybot 已就绪 ================" -ForegroundColor Green
    if (-not $SinglePort) {
        Write-Host "  前端热更新界面 : http://127.0.0.1:$FrontendPort/ui/static/"
    }
    Write-Host "  后端同源界面   : http://127.0.0.1:$BackendPort/ui"
    Write-Host "  API 接口文档   : http://127.0.0.1:$BackendPort/docs"
    Write-Host "  按 Ctrl+C 停止全部服务"
    Write-Host "===============================================" -ForegroundColor Green
    Write-Host ""

    if (-not $NoBrowser) {
        Start-Process $OpenUrl | Out-Null
    }

    while ($true) {
        if ($BackendProc.HasExited) {
            Write-Host "[后端] 进程已退出（退出码 $($BackendProc.ExitCode)）。" -ForegroundColor Yellow
            break
        }
        if (-not $SinglePort -and $null -ne $FrontendProc -and $FrontendProc.HasExited) {
            Write-Host "[前端] Vite 开发进程已退出。" -ForegroundColor Yellow
            break
        }
        Start-Sleep -Milliseconds 600
    }
} finally {
    Write-Host "`n[退出] 正在清理前后端进程..." -ForegroundColor DarkGray
    Stop-ProcTree -Proc $FrontendProc
    Stop-ProcTree -Proc $BackendProc
}
