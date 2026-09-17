$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PythonExe = Join-Path $ProjectRoot 'tts-server\.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot '.env'))) {
    throw 'ไม่พบ .env กรุณาคัดลอก .env.example เป็น .env และใส่ Discord token ก่อน'
}
if (-not (Test-Path -LiteralPath $PythonExe)) {
    throw 'ไม่พบ Python venv กรุณาทำขั้นตอน Native setup ใน README ก่อน'
}
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'discord-bot\node_modules'))) {
    throw 'ไม่พบ node_modules กรุณารัน npm install ใน discord-bot ก่อน'
}

# เปิดสองโปรเซสในหน้าต่างเดียว และปิดทั้งคู่เมื่อผู้ใช้กด Ctrl+C
$tts = Start-Process -FilePath $PythonExe -ArgumentList '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000' -WorkingDirectory (Join-Path $ProjectRoot 'tts-server') -PassThru -NoNewWindow
$bot = Start-Process -FilePath 'npm.cmd' -ArgumentList 'start' -WorkingDirectory (Join-Path $ProjectRoot 'discord-bot') -PassThru -NoNewWindow
try {
    Write-Host 'TTS server และ Discord bot เริ่มทำงานแล้ว กด Ctrl+C เพื่อหยุด'
    while (-not $tts.HasExited -and -not $bot.HasExited) { Start-Sleep -Seconds 1 }
    if ($tts.HasExited) { throw "TTS server หยุดทำงาน (exit $($tts.ExitCode))" }
    if ($bot.HasExited) { throw "Discord bot หยุดทำงาน (exit $($bot.ExitCode))" }
} finally {
    if (-not $bot.HasExited) { Stop-Process -Id $bot.Id }
    if (-not $tts.HasExited) { Stop-Process -Id $tts.Id }
}

