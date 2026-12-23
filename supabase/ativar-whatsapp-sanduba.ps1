# Liga o WhatsApp do SANDUBA DO DEL na D-API (23/12/2026). Rodar pelo ATIVAR-WHATSAPP-SANDUBA.bat.
# Nao mexe na Sabor da Carne: grava segredos com outro nome (SANDUBA_...) e recusa a sessao dela.
$ErrorActionPreference = 'Stop'
$ref = 'byamgmjeqawznkagouwd'
$env:Path = "C:\Program Files\nodejs;$env:Path"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Dapi([string]$method, [string]$path, [string]$key, [string]$body = '') {
  $tmp = [IO.Path]::GetTempFileName(); $bf = $null
  $cargs = @('-4', '-s', '-m', '30', '-o', $tmp, '-w', '%{http_code}', '-X', $method, '-H', "Authorization: $key", '-H', 'Content-Type: application/json')
  if ($body) { $bf = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($bf, $body); $cargs += @('--data-binary', "@$bf") }
  $code = & curl.exe @cargs "https://api.d-api.cloud/api/v1$path"
  $text = Get-Content $tmp -Raw -ErrorAction SilentlyContinue
  Remove-Item $tmp -ErrorAction SilentlyContinue
  if ($bf) { Remove-Item $bf -ErrorAction SilentlyContinue }
  return @{ code = [int]$code; text = $text }
}

Write-Host ''
Write-Host '=== WhatsApp do SANDUBA DO DEL na D-API ===' -ForegroundColor Cyan
Write-Host 'Antes: no painel da D-API (app.d-api.cloud), crie uma sessao NOVA so para o Sanduba.'
Write-Host 'NAO use a sessao da Sabor da Carne: ela sairia do ar.' -ForegroundColor Yellow
Write-Host ''
$secure = Read-Host 'Cole a API KEY da D-API (nao aparece na tela)' -AsSecureString
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim()
$session = (Read-Host 'Cole o ID da sessao NOVA, do Sanduba').Trim()
if (-not $key -or -not $session) { Write-Host 'Faltou a chave ou a sessao.' -ForegroundColor Red; exit 1 }
$sid = [uri]::EscapeDataString($session)

$list = Dapi 'GET' '/sessions' $key
if ($list.code -eq 401 -or $list.code -eq 403) { Write-Host 'A D-API recusou a CHAVE (copie de novo no painel).' -ForegroundColor Red; exit 1 }
if ($list.code -ne 200) { Write-Host "D-API respondeu $($list.code): $($list.text)" -ForegroundColor Red; exit 1 }
$s = Dapi 'GET' "/sessions/$sid" $key
if ($s.code -eq 404) {
  Write-Host "Sessao '$session' nao encontrada. Sessoes desta conta:" -ForegroundColor Red
  Write-Host $list.text
  exit 1
}
# Trava: sessao que ja avisa o sistema da Sabor da Carne nao pode ser usada aqui
if ("$($s.text)" -match 'whatsapp-dapi-webhook') {
  Write-Host 'PAREI: essa sessao e a da SABOR DA CARNE. Crie outra sessao na D-API para o Sanduba.' -ForegroundColor Red
  exit 1
}
if ("$($s.text)" -match '"status"\s*:\s*"(connected|open|online)"') {
  Write-Host 'ATENCAO: essa sessao ja tem um celular conectado.' -ForegroundColor Yellow
  $sure = Read-Host 'Tem certeza de que e a do Sanduba? Digite SIM para continuar'
  if ($sure -ne 'SIM') { Write-Host 'Nada foi alterado.'; exit 1 }
}
Write-Host 'Chave e sessao conferidas.' -ForegroundColor Green

$token = -join ((48..57) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
Write-Host 'Gravando no Supabase...'
npx --yes supabase secrets set --project-ref $ref --yes "SANDUBA_DAPI_API_KEY=$key" "SANDUBA_DAPI_SESSION_ID=$session" "SANDUBA_DAPI_WEBHOOK_TOKEN=$token" | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host 'Falhou ao gravar os segredos.' -ForegroundColor Red; exit 1 }

$hook = "https://$ref.supabase.co/functions/v1/sanduba-whatsapp?token=$token"
$r1 = Dapi 'POST' "/sessions/$sid/webhook" $key (@{ webhookUrl = $hook } | ConvertTo-Json -Compress)
$events = @{}
foreach ($e in 'messages.received', 'messages.sent', 'connection.status') { $events[$e] = @{ enabled = $true; webhookUrl = $hook } }
$r2 = Dapi 'POST' "/sessions/$sid/webhook-config" $key (@{ enabled = $true; type = 'single'; events = $events } | ConvertTo-Json -Depth 5 -Compress)
if ($r1.code -ge 300 -and $r2.code -ge 300) { Write-Host "A D-API nao aceitou o endereco dos avisos ($($r1.code)/$($r2.code)). Me mande esta tela." -ForegroundColor Red; exit 1 }

Write-Host ''
Write-Host 'PRONTO. Falta ler o QR Code:' -ForegroundColor Green
Write-Host 'No sistema do Sanduba: Configuracoes > Delivery > WhatsApp, e leia com o celular do Sanduba.'
Write-Host 'Depois volte na conversa com o Claude e escreva: "conectei".'
