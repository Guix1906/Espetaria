# Guarda a chave do SEGUNDO NUMERO do Sanduba na D-API (01/01/2027). Rodar pelo CHAVE-SEGUNDO-NUMERO-SANDUBA.bat.
# So grava SANDUBA_DAPI_API_KEY_2 e SANDUBA_DAPI_SESSION_ID_2: o numero atual e a Sabor da Carne nao mudam.
$ErrorActionPreference = 'Stop'
$ref = 'byamgmjeqawznkagouwd'
$first = 'sandubadodel'
$env:Path = "C:\Program Files\nodejs;$env:Path"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Dapi([string]$path, [string]$key) {
  $tmp = [IO.Path]::GetTempFileName()
  $code = & curl.exe -4 -s -m 30 -o $tmp -w '%{http_code}' -H "Authorization: $key" "https://api.d-api.cloud/api/v1$path"
  $text = [IO.File]::ReadAllText($tmp)
  Remove-Item $tmp -ErrorAction SilentlyContinue
  return @{ code = [int]$code; text = $text }
}
function Stop-Here([string]$why) { Write-Host ''; Write-Host $why -ForegroundColor Red; Write-Host 'Nada foi alterado.'; exit 1 }

Write-Host ''
Write-Host '=== Segundo numero de WhatsApp do SANDUBA DO DEL ===' -ForegroundColor Cyan
Write-Host 'Cole a chave (API KEY) do segundo numero e aperte Enter.'
Write-Host 'Para colar: botao direito do mouse. A chave nao aparece na tela, e normal.'
Write-Host ''
$secure = Read-Host 'Chave do segundo numero' -AsSecureString
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim()
if (-not $key) { Stop-Here 'Nenhuma chave foi colada.' }

Write-Host 'Conferindo na D-API...'
$list = Dapi '/sessions' $key
if ($list.code -eq 401 -or $list.code -eq 403) { Stop-Here 'A D-API recusou a chave. Copie de novo no painel deles.' }
if ($list.code -ne 200) { Stop-Here "A D-API nao respondeu direito (codigo $($list.code)). Tente de novo em 1 minuto." }
$body = $list.text | ConvertFrom-Json
$items = if ($body -is [array]) { $body } elseif ($body.sessions) { $body.sessions } elseif ($body.data) { $body.data } else { $body.items }
$ids = @($items | ForEach-Object { if ($_.sessionId) { $_.sessionId } elseif ($_.session_id) { $_.session_id } else { $_.id } } | Where-Object { $_ })
if (-not $ids.Count) { Stop-Here 'Esta chave nao tem nenhuma conexao na D-API.' }
# Chave de um numero so: lista uma conexao. Chave da conta: lista todas, e vale a de nome SANDUBADODEL2
$session = if ($ids.Count -eq 1) { "$($ids[0])" } else { "$($ids | Where-Object { $_ -ieq 'sandubadodel2' } | Select-Object -First 1)" }
if (-not $session) { Stop-Here "Nao achei a conexao SANDUBADODEL2. Conexoes desta chave: $($ids -join ', ')" }
if ($session -ieq $first) { Stop-Here 'Esta e a chave do numero ATUAL. Copie a do segundo numero (SANDUBADODEL2).' }
$s = Dapi "/sessions/$([uri]::EscapeDataString($session))" $key
if ($s.code -ne 200) { Stop-Here "A D-API nao abriu a conexao '$session' (codigo $($s.code))." }
if ($s.text -match 'whatsapp-dapi-webhook') { Stop-Here 'PAREI: esta conexao e a da SABOR DA CARNE.' }
Write-Host "Chave conferida: conexao $session" -ForegroundColor Green

Write-Host 'Guardando no sistema (pode levar 1 minuto)...'
npx --yes supabase secrets set --project-ref $ref --yes "SANDUBA_DAPI_API_KEY_2=$key" "SANDUBA_DAPI_SESSION_ID_2=$session" | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host 'Nao consegui guardar. Mande uma foto desta tela para o Claude.' -ForegroundColor Red; exit 1 }

Write-Host ''
Write-Host 'PRONTO. Agora, no sistema do Sanduba:' -ForegroundColor Green
Write-Host 'Configuracoes > Delivery > WhatsApp > Segundo numero > Gerar QR Code'
Write-Host ''