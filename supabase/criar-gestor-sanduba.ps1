# Cria o gestor total (MASTER) do Sanduba do Del quando nenhum dono tem login.
# A senha e digitada aqui, vai direto para o servidor e nao fica gravada em lugar nenhum.
# Usa a acao setup_first_admin da Edge Function manage-staff, que se recusa a rodar se ja houver um dono com login.
param([switch]$SoVerificar)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$email = 'admin@sandubadodel.com.br'
$nome = 'Administrador Sanduba do Del'

$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env.pontox.local'
$cfg = @{}
foreach ($line in [IO.File]::ReadAllLines($envFile)) {
  if ($line -match '^\s*(VITE_[A-Z_]+)\s*=\s*"?([^"]*)"?\s*$') { $cfg[$Matches[1]] = $Matches[2].Trim() }
}
if (-not $cfg['VITE_SUPABASE_URL'] -or -not $cfg['VITE_SUPABASE_ANON_KEY']) { Write-Host 'Nao achei as chaves do site em .env.pontox.local.' -ForegroundColor Red; exit 1 }

function Invoke-Equipe($body) {
  $body['loja'] = 'pontox'
  $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress))
  $key = $cfg['VITE_SUPABASE_ANON_KEY']
  try {
    return Invoke-RestMethod -Method Post -Uri ($cfg['VITE_SUPABASE_URL'] + '/functions/v1/manage-staff') -Headers @{ apikey = $key; Authorization = "Bearer $key" } -ContentType 'application/json; charset=utf-8' -Body $bytes
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.Response) {
      $reader = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream(), [Text.Encoding]::UTF8)
      $text = $reader.ReadToEnd()
      try { $msg = ($text | ConvertFrom-Json).error } catch { if ($text) { $msg = $text } }
    }
    throw $msg
  }
}

function Read-Senha($texto) {
  $s = Read-Host $texto -AsSecureString
  $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}

try {
  $livre = (Invoke-Equipe @{ action = 'setup_status' }).needs_setup
  if ($SoVerificar) { Write-Host "pode criar: $livre"; exit 0 }
  if (-not $livre) { Write-Host 'Ja existe um dono com login. Entre com ele e use a tela Equipe.' -ForegroundColor Yellow; exit 1 }

  Write-Host ''
  Write-Host 'Gestor total do Sanduba do Del' -ForegroundColor Cyan
  Write-Host "E-mail de entrada: $email"
  Write-Host 'Escolha a senha (minimo 8 caracteres). As letras nao aparecem enquanto voce digita.'
  Write-Host ''
  while ($true) {
    $senha = Read-Senha 'Senha'
    if ($senha.Length -lt 8) { Write-Host 'A senha precisa ter pelo menos 8 caracteres.' -ForegroundColor Yellow; continue }
    if ($senha -cne (Read-Senha 'Digite de novo')) { Write-Host 'As duas senhas estao diferentes. Tente outra vez.' -ForegroundColor Yellow; continue }
    break
  }
  Invoke-Equipe @{ action = 'setup_first_admin'; email = $email; name = $nome; password = $senha } | Out-Null
  $senha = $null
  Write-Host ''
  Write-Host 'PRONTO! Gestor criado.' -ForegroundColor Green
  Write-Host "Entre em https://sandubadodel.pontopdv.tech com $email e a senha que voce escolheu."
} catch {
  Write-Host "Nao deu certo: $_" -ForegroundColor Red
  exit 1
}
