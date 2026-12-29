# Instalar a atualização automática no PC da loja (instruções para o Claude Code)

Objetivo: o programa de impressão deste PC passa a se atualizar sozinho pelo GitHub
(https://github.com/Guix1906/Espetaria, pasta `printer-bridge`, um ramo por loja). Fazer UMA vez.
Depois disso, toda mudança enviada para ESTA loja (`tools/enviar-atualizacao.mjs`) chega aqui em até 3 minutos, sem ninguém mexer.
A loja vem do `DB_SCHEMA` no `.env`: `public` (ou sem a linha) = Sabor da Carne, `pontox` = Sanduba do Del.

## Regras
- NUNCA apagar, sobrescrever ou mostrar o `.env` (tem a chave do Supabase e os IPs das impressoras).
  Antes de tudo: copiar para `.env.bak` e, no fim, conferir que o `.env` continua igual.
- Não mexer nas impressoras do Anota AI.

## Passos
1. Achar a pasta do printer-bridge que está rodando aqui (tem `3-INICIAR-IMPRESSAO.bat` e `.env`).
   Ver COMO ele roda hoje (processos `node`: `Get-CimInstance Win32_Process -Filter "name='node.exe'" | select ProcessId,CommandLine`).
   - `node runner.js` = já usa o supervisor (bom).
   - `node src/index.js` = roda SEM atualização automática; precisa passar a usar o `runner.js`.
2. Baixar a versão nova do GitHub (clone ou ZIP numa pasta à parte) e copiar por cima da pasta atual:
   `runner.js`, `updater.js`, `package.json`, `package-lock.json`, os `.bat`, `iniciar-oculto.vbs` e a pasta `src/` inteira.
   (Programas de antes de 24/12 não atualizam o `runner.js` e o `updater.js` sozinhos. Por isso esta cópia manual.)
3. Apagar o `version.json` antigo (ele marca a versão; sem ele, o programa confere tudo de novo na 1ª abertura).
4. `npm install --omit=dev` dentro da pasta. Opcional: `npm install` + `npx vitest run` (deve passar tudo).
5. Parar o programa antigo (só os processos `node` dele) e iniciar pelo supervisor:
   - com janela: `3-INICIAR-IMPRESSAO.bat`;
   - invisível e ligando junto com o Windows: `INSTALAR-INICIO-AUTOMATICO.bat` (log em `impressao.log`).
   Garantir que fica UMA cópia só rodando (duas imprimiriam em dobro).
6. Conferir no log: `[runner] Supervisor...`, `[bridge]` conectado ao Supabase, e nenhum erro do `[updater]`.
   `http://127.0.0.1:<PORT>/status` deve responder.
7. Teste: pedido de delivery de teste com 1 espeto + 1 suco (ou cerveja). O cupom da CHURRASQUEIRA
   precisa trazer o suco/cerveja junto com o espeto, cliente e endereço. Cancelar o pedido de teste depois.
8. Explicar ao dono (Guilherme) em português simples o que foi feito.

## Como funciona depois
- A cada 3 minutos o `runner.js` olha o último commit de `printer-bridge` no ramo da loja (o `main` não mexe em nenhum PC).
- Se mudou: baixa tudo antes de gravar, guarda a versão atual em `src.anterior`, troca, espera o cupom em impressão
  terminar e reinicia o programa.
- Se a versão nova cair em menos de 90 segundos, volta sozinho para `src.anterior` e não tenta essa versão de novo
  (fica em `version.json` como `bad`).
- `runner.js`/`updater.js` também se atualizam sozinhos, mas não voltam sozinhos se vierem com defeito.
