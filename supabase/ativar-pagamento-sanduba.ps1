# Cadastra a chave do Mercado Pago do Sanduba do Del. Rodar pelo ATIVAR-PAGAMENTO-SANDUBA.bat.
# A chave vai direto para o cofre do Supabase: nao fica em arquivo, no site nem no GitHub.
$ErrorActionPreference = 'Stop'
$ref = 'byamgmjeqawznkagouwd'
$env:Path = "C:\Program Files\nodejs;$env:Path"
Set-Location (Split-Path $PSScriptRoot -Parent)

Write-Host ''
Write-Host '=== Pagamento online do Sanduba do Del (Mercado Pago) ===' -ForegroundColor Cyan
Write-Host 'No site do Mercado Pago, entre na conta que vai RECEBER o dinheiro:'
Write-Host '  mercadopago.com.br/developers > Suas integracoes > sua aplicacao > Credenciais de producao'
Write-Host 'Copie o ACCESS TOKEN (comeca com APP_USR-). Nao e a Public Key.'
Write-Host ''
$secure = Read-Host 'Cole o Access Token (nao aparece na tela)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto($ptr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
if ($key -notmatch '^(APP_USR|TEST)-[A-Za-z0-9\-_]+$') { Write-Host 'Isso nao parece um Access Token do Mercado Pago.' -ForegroundColor Red; exit 1 }

try { $me = Invoke-RestMethod 'https://api.mercadopago.com/users/me' -Headers @{ Authorization = "Bearer $key" } -TimeoutSec 30 }
catch { Write-Host 'O Mercado Pago recusou a chave. Copie de novo e tente outra vez.' -ForegroundColor Red; exit 1 }
Write-Host "Chave conferida. O dinheiro vai cair na conta: $($me.nickname)" -ForegroundColor Green
if ((Read-Host 'Essa e a conta do Sanduba? (S/N)') -notmatch '^[sS]') { Write-Host 'Nada foi gravado.'; exit 1 }

# Senha do aviso de pagamento, com gerador seguro
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($bytes); $rng.Dispose()
$token = -join ($bytes | ForEach-Object { $_.ToString('x2') })

$file = [IO.Path]::GetTempFileName()
try {
  [IO.File]::WriteAllText($file, "SANDUBA_MP_ACCESS_TOKEN=$key`nSANDUBA_MP_WEBHOOK_TOKEN=$token`n")
  Write-Host 'Gravando no Supabase...'
  npx supabase secrets set --project-ref $ref --yes --env-file $file | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host 'Nao consegui gravar. Mande uma foto desta tela para o Claude.' -ForegroundColor Red; exit 1 }
} finally { Remove-Item $file -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host 'PRONTO. Chave guardada.' -ForegroundColor Green
Write-Host 'Agora, no sistema do Sanduba: Configuracoes > Pagamentos > Pagamento online > Conferir > Ligar.'
Write-Host 'Depois faca um pedido de teste de valor baixo no PIX e outro no cartao.'
