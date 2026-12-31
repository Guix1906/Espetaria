# Copia diaria do banco das duas lojas (Sabor da Carne = public, Sanduba do Del = pontox), 31/12/2026.
# So LE o banco (pg_dump). Nenhuma senha fica guardada: o Supabase CLI, ja conectado neste PC, cria uma temporaria.
# Cada copia tem dois arquivos: ponto-DATA.dump (lojas) e acessos-DATA.dump (logins e tarefas agendadas).
# ATENCAO: tem dados de clientes. Nunca colocar no GitHub nem mandar para outra pessoa.
param(
  [string]$Destino = (Join-Path $env:OneDrive 'Backup do Ponto'),
  [int]$Dias = 30,
  [int]$Meses = 12
)
$ErrorActionPreference = 'Stop'
$projeto = 'byamgmjeqawznkagouwd'
$bin = 'C:\Program Files\PostgreSQL\17\bin'
$raiz = Split-Path $PSScriptRoot -Parent
$env:Path = "C:\Program Files\nodejs;$env:Path"
$carimbo = Get-Date -Format 'yyyy-MM-dd_HHmm'
$status = Join-Path $Destino 'ULTIMO-BACKUP.txt'
$tmp = Join-Path $env:TEMP "ponto-backup-$PID"

function Invoke-Tool([string]$Exe, [string[]]$Lista) {
  # Mensagens dos programas vao para arquivo: no PowerShell 5.1 elas parariam o script mesmo sem erro
  $antes = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $saida = & $Exe @Lista 2>"$tmp\erro.txt" } finally { $ErrorActionPreference = $antes }
  if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $Exe -Leaf) parou: $((Get-Content "$tmp\erro.txt" -Tail 3) -join ' ')" }
  return $saida
}

function Measure-Dump([string]$Arquivo) {
  # Le a copia inteira de volta e conta as linhas de cada tabela: arquivo estragado falha aqui
  $texto = "$tmp\conferir.sql"
  Invoke-Tool "$bin\pg_restore.exe" @('--data-only', '-f', $texto, $Arquivo) | Out-Null
  $linhas = @{}; $tabela = $null
  $leitor = New-Object IO.StreamReader($texto)
  try {
    while ($null -ne ($l = $leitor.ReadLine())) {
      if ($tabela) { if ($l -eq '\.') { $tabela = $null } else { $linhas[$tabela]++ } }
      elseif ($l.StartsWith('COPY ')) { $tabela = $l.Split(' ')[1]; $linhas[$tabela] = 0 }
    }
  } finally { $leitor.Close(); Remove-Item $texto -Force }
  return $linhas
}

function Show-Aviso([string]$Texto) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $n = New-Object Windows.Forms.NotifyIcon
    $n.Icon = [Drawing.SystemIcons]::Warning; $n.Visible = $true
    $n.ShowBalloonTip(15000, 'Backup do Ponto', $Texto, 'Warning'); Start-Sleep -Seconds 15; $n.Dispose()
  } catch { }
}

$trava = New-Object Threading.Mutex($false, 'BackupDoPonto')
if (-not $trava.WaitOne(0)) { exit 0 }
try {
  New-Item -ItemType Directory -Force $Destino, $tmp | Out-Null
  Set-Location $raiz

  $roteiro = (Invoke-Tool 'npx.cmd' @('--yes', 'supabase@3.8.0', 'db', 'dump', "--remote=$projeto", '--dry-run', '--schema', 'pontox')) -join "`n"
  foreach ($nome in 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE') {
    $m = [regex]::Match($roteiro, "export $nome=""([^""]*)""")
    if (-not $m.Success) { throw 'O Supabase nao liberou a conexao. O login deste PC pode ter vencido: rode npx supabase login.' }
    Set-Item "env:$nome" $m.Groups[1].Value
  }
  $env:PGSSLMODE = 'require'; $env:PGCONNECT_TIMEOUT = '30'
  $roteiro = $null

  $lojas = "$tmp\ponto-$carimbo.dump"; $acessos = "$tmp\acessos-$carimbo.dump"
  Invoke-Tool "$bin\pg_dump.exe" @('--role', 'postgres', '-Fc', '--schema=public', '--schema=pontox', '-f', $lojas) | Out-Null
  Invoke-Tool "$bin\pg_dump.exe" @('--role', 'postgres', '-Fc', '--data-only', '--table=auth.users', '--table=auth.identities', '--table=cron.job', '-f', $acessos) | Out-Null

  $n = Measure-Dump $lojas
  $a = Measure-Dump $acessos
  foreach ($t in 'public.products', 'public.orders', 'public.payments', 'public.delivery_orders', 'pontox.products', 'pontox.orders', 'pontox.payments', 'pontox.customers') {
    if (-not $n[$t]) { throw "A copia veio sem dados em $t." }
  }
  if (-not $a['auth.users']) { throw 'A copia veio sem os logins da equipe.' }

  Move-Item $lojas, $acessos $Destino -Force

  # Guarda os ultimos $Dias dias e a primeira copia de cada mes por $Meses meses. So apaga arquivos com o nome deste programa.
  $copias = Get-ChildItem $Destino -File | Where-Object { $_.Name -match '^(ponto|acessos)-(\d{4}-\d{2}-\d{2})_\d{4}\.dump$' } |
    ForEach-Object { [pscustomobject]@{ Arquivo = $_; Tipo = $Matches[1]; Data = [datetime]$Matches[2] } }
  $mensais = $copias | Group-Object { "$($_.Tipo)-$($_.Data.ToString('yyyy-MM'))" } | ForEach-Object { ($_.Group | Sort-Object { $_.Arquivo.Name })[0].Arquivo.Name }
  foreach ($c in $copias) {
    $diaria = $c.Data -ge (Get-Date).Date.AddDays(-$Dias)
    $mensal = $mensais -contains $c.Arquivo.Name -and $c.Data -ge (Get-Date).Date.AddMonths(-$Meses)
    if (-not $diaria -and -not $mensal) { Remove-Item $c.Arquivo.FullName -Force }
  }

  $total = ($n.Values | Measure-Object -Sum).Sum
  $mb = [math]::Round((Get-Item "$Destino\ponto-$carimbo.dump").Length / 1MB, 1)
  @("Backup OK em $(Get-Date -Format 'dd/MM/yyyy HH:mm')", "Arquivo: ponto-$carimbo.dump ($mb MB), $($n.Count) tabelas, $total registros",
    "Sabor da Carne: $($n['public.orders']) pedidos de mesa, $($n['public.delivery_orders']) deliveries, $($n['public.payments']) pagamentos, $($n['public.products']) produtos",
    "Sanduba do Del: $($n['pontox.orders']) pedidos de mesa, $($n['pontox.delivery_orders']) deliveries, $($n['pontox.payments']) pagamentos, $($n['pontox.products']) produtos, $($n['pontox.customers']) clientes",
    "Logins da equipe: $($a['auth.users'])") | Set-Content $status -Encoding UTF8
  Get-Content $status -Encoding UTF8
}
catch {
  $motivo = $_.Exception.Message
  "ATENCAO: o backup de $(Get-Date -Format 'dd/MM/yyyy HH:mm') FALHOU.`r`nMotivo: $motivo`r`nAs copias anteriores continuam guardadas." | Set-Content $status -Encoding UTF8
  Write-Host "FALHOU: $motivo"
  Show-Aviso "O backup de hoje falhou: $motivo"
  exit 1
}
finally {
  'PGPASSWORD', 'PGUSER', 'PGHOST' | ForEach-Object { Remove-Item "env:$_" -ErrorAction SilentlyContinue }
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  $trava.ReleaseMutex()
}
