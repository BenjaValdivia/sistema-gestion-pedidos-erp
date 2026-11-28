<#
.SYNOPSIS
  Compila ERP-Pedidos.exe (lanzador de escritorio) con PyInstaller.

.DESCRIPTION
  - Usa (o crea) el entorno virtual .venv en la raíz del repositorio.
  - Instala las dependencias de desktop-requirements.txt.
  - Genera un único ejecutable sin consola y lo deja en la raíz del proyecto,
    junto a docker-compose.yml (el lanzador localiza el proyecto desde ahí).

.PARAMETER Shortcut
  Crea además un acceso directo "ERP Pedidos" en el Escritorio que apunta al .exe.

.PARAMETER PythonShortcut
  No compila: crea un acceso directo "ERP Pedidos" en el Escritorio que ejecuta
  desktop_launcher.py con .venv\Scripts\pythonw.exe (firmado por la Python Software
  Foundation). Úsalo si Smart App Control / Control de aplicaciones de Windows bloquea
  ERP-Pedidos.exe por no estar firmado.

.EXAMPLE
  .\build_exe.ps1
  .\build_exe.ps1 -Shortcut
  .\build_exe.ps1 -PythonShortcut
#>
param(
    [switch]$Shortcut,
    [switch]$PythonShortcut
)

function New-DesktopShortcut([string]$Target, [string]$Arguments, [string]$WorkDir) {
    $desktop = [Environment]::GetFolderPath('Desktop')
    $lnkPath = Join-Path $desktop 'ERP Pedidos.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($lnkPath)
    $lnk.TargetPath = $Target
    $lnk.Arguments = $Arguments
    $lnk.WorkingDirectory = $WorkDir
    $lnk.Description = 'ERP Pedidos - entorno local'
    $lnk.Save()
    Write-Host "==> Acceso directo creado: $lnkPath" -ForegroundColor Green
}

# 'Continue': en Windows PowerShell 5.1 la salida por stderr de pip/PyInstaller (logs INFO)
# se trataría como error con 'Stop'. Los comandos nativos se validan con $LASTEXITCODE.
$ErrorActionPreference = 'Continue'
$root = $PSScriptRoot
Set-Location $root

$python = Join-Path $root '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    Write-Host '==> Creando entorno virtual .venv' -ForegroundColor Cyan
    py -3.12 -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear .venv (se requiere Python 3.12+ y el lanzador "py").' }
}

Write-Host '==> Instalando dependencias del lanzador' -ForegroundColor Cyan
& $python -m pip install --disable-pip-version-check -q -r desktop-requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Falló la instalación de dependencias.' }

if ($PythonShortcut) {
    $pythonw = Join-Path $root '.venv\Scripts\pythonw.exe'
    New-DesktopShortcut -Target $pythonw -Arguments ('"' + (Join-Path $root 'desktop_launcher.py') + '"') -WorkDir $root
    return
}

# Si el exe anterior está abierto, PyInstaller no podrá reemplazarlo
if (Get-Process -Name 'ERP-Pedidos' -ErrorAction SilentlyContinue) {
    throw 'ERP-Pedidos.exe está en ejecución. Ciérralo antes de compilar.'
}

Write-Host '==> Compilando con PyInstaller' -ForegroundColor Cyan
& $python -m PyInstaller --noconfirm --clean --onefile --windowed --name 'ERP-Pedidos' desktop_launcher.py
if ($LASTEXITCODE -ne 0) { throw 'PyInstaller terminó con error.' }

$exe = Join-Path $root 'ERP-Pedidos.exe'
Move-Item -Force -ErrorAction Stop (Join-Path $root 'dist\ERP-Pedidos.exe') $exe
Write-Host "==> Ejecutable listo: $exe" -ForegroundColor Green

if ($Shortcut) {
    New-DesktopShortcut -Target $exe -Arguments '' -WorkDir $root
}

$sac = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState
if ($sac -eq 1) {
    Write-Warning ('Smart App Control está ACTIVADO: Windows bloqueará ERP-Pedidos.exe porque no está firmado. ' +
                   'Usa .\build_exe.ps1 -PythonShortcut para crear un acceso directo equivalente con pythonw.exe.')
}
