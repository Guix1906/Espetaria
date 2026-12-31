# Cria a tarefa do Windows que faz o backup todo dia ao meio-dia (as duas lojas fechadas).
# PC desligado na hora: faz assim que ligar. Falhou: tenta de novo a cada 15 minutos, 3 vezes.
# Desligar: Unregister-ScheduledTask -TaskName 'Backup do Ponto'
$ErrorActionPreference = 'Stop'
$programa = Join-Path $PSScriptRoot 'fazer-backup.ps1'
$acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$programa`""
$hora = New-ScheduledTaskTrigger -Daily -At '12:00'
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 15) -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$quem = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive
Register-ScheduledTask -TaskName 'Backup do Ponto' -Description 'Copia diaria do banco das duas lojas' -Action $acao -Trigger $hora -Settings $ajustes -Principal $quem -Force | Out-Null
Write-Host 'Backup diario ligado: todo dia ao meio-dia.'
