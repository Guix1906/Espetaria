# Cadastra a chave da Notaas (nota fiscal) do Sanduba do Del. Rodar pelo ATIVAR-NOTA-FISCAL-SANDUBA.bat.
# A chave vai direto para o cofre do Supabase: nao fica em arquivo, no site nem no GitHub.
$ErrorActionPreference = 'Stop'
$ref = 'byamgmjeqawznkagouwd'
$env:Path = "C:\Program Files\nodejs;$env:Path"
Set-Location (Split-Path $PSScriptRoot -Parent)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Write-Host ''
Write-Host '=== Nota fiscal do Sanduba do Del (Notaas) ===' -ForegroundColor Cyan
Write-Host 'No painel da Notaas (platform.notaas.com.br), com a empresa em HOMOLOGACAO:'
Write-Host '  API Keys > Nova Key > escolha o projeto do Sanduba > copie a chave (comeca com ntaas_)'
Write-Host 'A senha do certificado NAO e pedida aqui: ela so vai no painel da Notaas.'
Write-Host ''
$secure = Read-Host 'Cole a chave (nao aparece na tela)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto($ptr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
if ($key -match '^ntaas_org_') { Write-Host 'Essa e a chave da organizacao. Precisa ser a do PROJETO (API Keys > Nova Key).' -ForegroundColor Red; exit 1 }
if ($key -notmatch '^ntaas_[A-Za-z0-9_\-]{10,}$') { Write-Host 'Isso nao parece uma chave da Notaas.' -ForegroundColor Red; exit 1 }

# Consulta uma nota que nao existe: 404 = chave aceita. Nao emite nada.
$code = 0
try { $code = [int](Invoke-WebRequest 'https://platform.notaas.com.br/api/v1/nfe/invoices/00000000-0000-4000-8000-000000000000/status' -Headers @{ 'x-api-key' = $key } -UseBasicParsing -TimeoutSec 30).StatusCode }
catch { if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode } }
if ($code -eq 401 -or $code -eq 403) { Write-Host 'A Notaas recusou a chave. Copie de novo e tente outra vez.' -ForegroundColor Red; exit 1 }
if ($code -eq 0 -or $code -ge 500) { Write-Host 'Nao consegui falar com a Notaas agora. Confira a internet e tente de novo.' -ForegroundColor Red; exit 1 }
Write-Host 'Chave aceita pela Notaas.' -ForegroundColor Green

$file = [IO.Path]::GetTempFileName()
try {
  [IO.File]::WriteAllText($file, "SANDUBA_NOTAAS_KEY=$key`n")
  Write-Host 'Gravando no Supabase...'
  npx supabase secrets set --project-ref $ref --yes --env-file $file | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host 'Nao consegui gravar. Mande uma foto desta tela para o Claude.' -ForegroundColor Red; exit 1 }
} finally { Remove-Item $file -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host 'PRONTO. Chave guardada.' -ForegroundColor Green
Write-Host 'Agora, no sistema do Sanduba: Notas fiscais > abra uma venda > Emitir nota.'
