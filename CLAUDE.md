# Ponto — sistema da Espetaria Sabor da Carne

Sistema de gestão de restaurante (espetaria): salão/mesas, área do garçom no celular,
produção (churrasqueira, cozinha, bar), caixa, delivery com cardápio digital, estoque
diário, financeiro e relatórios. Dono: Guilherme (fala português, não é programador —
explicar passo a passo, em linguagem simples, e sempre verificar no navegador).

## Stack
- React 18 + TypeScript + Vite + Tailwind + Zustand (stores em `src/stores`). PWA.
- Supabase (Postgres + RLS + Realtime + Edge Function `manage-staff`). Migrações em `supabase/migrations` (00001 a 00033).
  `supabase/setup_complete.sql` acumula todas — ao criar migração nova, anexar o conteúdo nele também.
- Gráficos: ApexCharts (`src/components/charts/Chart.tsx`, carregado sob demanda).
- `printer-bridge/`: programa Node que roda no PC da loja, lê `print_queue` do Supabase e imprime ESC/POS nas térmicas Epson (porta 9100).
- Publicação: **Cloudflare Workers** (arquivos estáticos), worker `espetaria-sabor-da-carne` (conta guigos191@gmail.com, `npx wrangler whoami`)
  → **https://sabordacarne.pontopdv.tech** (custom domain em `wrangler.jsonc`; desde 21/10). Publicar: `npm run deploy` (vite build com
  `@cloudflare/vite-plugin` gera `dist/wrangler.json`, depois `wrangler deploy`). Chaves VITE_* para o build local ficam em
  `.env.production.local` (fora do git). Cache em `public/_headers`. Vercel (`sabordacarne.vercel.app`) ficou só de reserva.
  DNS do `pontopdv.tech` agora na Cloudflare (nameservers naya/noel; registro pago na Hostinger).
  Domínio `pontopdv.tech` (Hostinger, DNS na Hostinger): cada sistema do dono = um subdomínio (CNAME → `cname.vercel-dns.com`), raiz livre.
  Endereço oficial no app: `VITE_PUBLIC_APP_URL` (Vercel) via `src/lib/publicUrl.ts` (QR Code, links). Secrets: `APP_URL` = domínio novo,
  `ALLOWED_ORIGIN` = lista separada por vírgula (lida por `supabase/functions/_shared/cors.ts`).
  As chaves do site (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) estão cadastradas na Vercel, não em arquivo local.
  `.vercelignore` impede enviar `printer-bridge/`, `supabase/` e `.env*`.

## Como rodar e testar
- Demonstração local (sem banco, entra direto como Master): `.claude/launch.json` → "demo" (porta 3003).
- `npx tsc --noEmit -p .` · `npx vitest run` (210 testes) · `npx vite build` (sempre build normal, nunca `--mode demo`, antes de publicar).
- printer-bridge: `cd printer-bridge; npm start` (modo `PRINT_MODE=simulate` grava cupons em `impressoes-simuladas/`). Testes: `npx vitest run`.
  Impressora no USB (20/12): `PRINTER_*=usb:NOME` (compartilhada neste PC) ou `\\PC\NOME` (outro PC); envia RAW com `copy /b` e testa com `net view` (`transport.js`, teste `usb_share.test.js`). Só no Windows.
  Para o dono (duplo clique): `1-CONFIGURAR-IMPRESSORAS.bat` (assistente `src/setup.js`: pergunta IPs, testa porta 9100, grava `.env`),
  `2-IMPRIMIR-TESTE.bat` (check + `test-print ALL`), `3-INICIAR-IMPRESSAO.bat` (worker).

## Regras do projeto
- **Publicação obrigatória**: Toda vez que o dono pedir uma atualização, as alterações DEVEM ser commitadas e enviadas ao GitHub (git push origin main) e publicadas no Cloudflare (npm run deploy) para o domínio oficial https://sabordacarne.pontopdv.tech. Antes de publicar, sempre validar npx tsc --noEmit e npx vitest run.
- Toda ação de negócio grava no banco via RPC (`callRpc` em `src/lib/remote.ts`, com atualização otimista + re-hidratação se o banco recusar). Produtos gravam via `src/lib/productSync.ts`.
- Nunca apagar venda/comanda: "excluir comanda" = anular (`void_tab_atomic`), fica na auditoria.
- Espeto "X com acompanhamento" usa o estoque do espeto "X" + 1 "Arroz" (regra pelo nome; 00031, gatilhos em
  `daily_prep_stock` repassam qualquer baixa/devolução do combo; saldo do combo = min(espeto, arroz)). No app: `src/lib/comboStock.ts`.
- Painel: `Atendimento` e `Salão e mesas` viraram uma tela só, `Salão` (`WaiterModule`; `TableGridView` é só atalho). Cardápio digital no menu = QR Code + link (`DigitalMenuQrView`).
  Status com cor única em `src/lib/statusStyles.ts` + `StatusTag`; botão padrão `src/components/ui/Button.tsx`. Auditoria lê `audit_logs` (`src/lib/auditData.ts`).
  Plano de layout em `docs/correcoes-layout.md` (etapas 1–4 concluídas em 17/10).
- Área do garçom (celular): Mesas (lista de ocupadas + grade de livres) / Prontos / Ajustes na barra inferior; avatar com Som e Sair;
  folhas `WaiterSheet` (abrir comanda, ponto da carne só com 3 pontos, revisar pedido). Painel admin continua com `TableCard`.
- Visão geral mostra SÓ a operação, sem nenhum valor em dinheiro (pedido do dono, 01/11); faturamento, resumo no WhatsApp e planilha do turno ficam em `ShiftSummaryCard` no Financeiro.
- Vários aparelhos (01/11): `callRpc` repete deadlock/rede com espera crescente; pedido recusado volta ao carrinho (`onRejected`); `hydrateAll` nunca apaga a tela em erro e busca em partes de 100 ids; canal caído é reaberto; celular que volta do bloqueio recarrega tudo. Testes em `src/lib/__tests__/concurrent_access.test.ts`.
- Cálculos da Visão geral: puros em `src/features/admin/dashboardMetrics.ts` (testados): alertas, casa × delivery agora, faturamento
  por canal (produtos sem taxas; delivery realizado = entregue ou pago). "Lançar pedido"/"Cobrar" abrem a mesa via `useNavFocusStore`.
- Estoque amarrado: garçom vê saldo por item e o carrinho bloqueia acima do estoque (`assertStock` em `useCartStore`). Gerente bloqueia/libera item no quadro "Espetos e porções disponíveis" (Visão geral).
- Login: abas Proprietário/Garçom na mesma moldura (`src/features/auth/AuthShell.tsx`). Perfil GARCOM sempre cai na área do garçom (`#/garcom`).
- Marca "Ponto": paleta terracota/tinta/papel (tokens em `src/index.css` e `tailwind.config.js`; cores padrão do Tailwind remapeadas para a paleta), fonte Jost (números com `font-mono` = Jost alinhada; JetBrains Mono só em cupom, `font-ticket`), logo `PontoLogo` em `BrandMark.tsx`. Visual sóbrio: cantos pequenos, sem emojis, sem pílulas com borda, textos sem Maiúsculas Em Tudo.
- Área do garçom precisa funcionar perfeitamente no celular (testar em 320, 360, 375 e 414px).
- WhatsApp automático do delivery: fila `whatsapp_outbox` → Edge Function `whatsapp-dispatch` (Z-API, deploy com `--no-verify-jwt`).
  Eventos: recebido, PIX confirmado, pronto (status `READY`), saiu, entregue, cancelado. Textos editáveis em Configurações → WhatsApp
  (`restaurant_settings.whatsapp_templates`); `{link}` aponta para a página pública `#/pedido/<id>` (RPC `get_delivery_tracking`, 00027); padrões em `src/lib/whatsappTemplates.ts` e cópia em `supabase/functions/whatsapp-dispatch/templates.ts` (teste garante que são iguais).
- Fluxo da churrasqueira (00028): espeto enviado já entra "Na brasa" (item GRILL nasce IN_PREPARATION por trigger; delivery/retirada nasce PREPARING).
  Churrasqueiro tem só "Espeto pronto" (`GrillKDSView`, 4 s para desfazer). Mesa → aviso na cozinha (`GrillReadyAlerts`); retirada → WhatsApp READY;
  delivery → pronto interno, cliente só é avisado no "Saiu para entrega". Retirada = `delivery_orders.order_type = 'PICKUP'` (cardápio digital, sem endereço/taxa). Consumir no local (02/11) = PICKUP com `notes` começando em `CONSUMIR NO LOCAL` (`isDineInOrder`, sem migração).
  Cancelar algo na brasa pergunta se volta ao estoque (`p_return_stock` em cancel_order_item_atomic, void_tab_atomic, cancel_delivery_order).
  Horários: `preparing_at/ready_at/cancelled_at` + tabela `delivery_order_status_history`.
- Robô de atendimento no WhatsApp (00029): Edge Function `whatsapp-bot` recebe o webhook "Ao receber" da Z-API (`?token=WHATSAPP_BOT_TOKEN`)
  e responde com o Gemini (chave do dono, `GEMINI_API_KEY`; modelo `GEMINI_MODEL`, padrão gemini-3.8-flash, via REST generateContent)
  usando cardápio/estoque/pedidos reais. Lógica pura em `logic.ts`
  (testada por `src/lib/__tests__/whatsapp_bot.test.ts` via import dinâmico, porque `supabase/` não vai para a Vercel).
  Config em `restaurant_settings.whatsapp_bot` (cartão em Configurações → WhatsApp): modo OFF/TEST/ALL — o mesmo número é usado
  pelo robô do Anota AI, então só ligar ALL quando o do Anota for desligado. Pausa quando chama atendente ou a equipe responde.
  Ativação: `supabase/ATIVAR-ROBO-WHATSAPP.bat` (pede a chave do Gemini, grava secrets, publica, copia a URL do webhook).
- Evolution API v2 (20/10): módulo `supabase/functions/_shared/evolution.ts` (`sendText`, `connectionState`, `normalizePhone`, testado em
  `src/lib/__tests__/evolution.test.ts`); `whatsapp-dispatch` usa ele quando `WHATSAPP_PROVIDER=evolution`. Webhook de mensagens recebidas:
  `whatsapp-evolution-webhook` (`--no-verify-jwt`, `?token=EVOLUTION_WEBHOOK_TOKEN`, loga MESSAGES_UPSERT e repassa ao `whatsapp-bot`;
  o robô lê o formato Evolution em `parseEvolutionIncoming` e responde pela Evolution quando `WHATSAPP_PROVIDER=evolution`).
  Falha do robô (Gemini/envio) → `audit_logs` action `WHATSAPP_BOT_ERRO` (chave mascarada); se o Gemini falha o cliente recebe
  HANDOFF_FALLBACK e a conversa pausa; Visão geral mostra alerta por 2 h (`botErrorAt`). Trocar chave: `supabase/TROCAR-CHAVE-GEMINI.bat`. Botão "Testar conexão"
  em Configurações → WhatsApp chama `whatsapp-status` (com JWT, Master/Gerente). Ativação: `supabase/ATIVAR-EVOLUTION.bat`.
  Evento novo `PREPARING` ("Pedido em preparo", só na transição PENDING/CONFIRMED → PREPARING) exige a migração 00034.
- D-API (10/11, substitui a Evolution): `_shared/dapi.ts` (api.d-api.cloud, header `Authorization: <key>`), `_shared/whatsapp.ts` escolhe pela `WHATSAPP_PROVIDER` (dapi|evolution).
  Webhook `whatsapp-dapi-webhook?token=DAPI_WEBHOOK_TOKEN` (`--no-verify-jwt`; connection.status → WHATSAPP_CONEXAO open/close; mensagens → robô). Parser `parseDapiIncoming` (teste `whatsapp_dapi.test.ts`).
  Secrets `DAPI_API_KEY`, `DAPI_SESSION_ID`, `DAPI_WEBHOOK_TOKEN`; ativação pelo dono: `supabase/ATIVAR-DAPI.bat`.
- Programa do PC (`desktop/`, Electron, 02/11): carrega o site de produção e mostra web.whatsapp.com em área própria abaixo das abas (`window.pontoDesktop`; lá as abas são só Sistema/WhatsApp; QR do robô em Configurações → WhatsApp). Instalador NSIS desde a 1.0.2 (o arquivo único se descompactava a cada abertura e demorava): copiar `desktop/` para fora do OneDrive (npm trava nele), `npm install; npm run dist` → `dist/Ponto.exe`. Site novo chega sozinho em até 1 minuto, com o programa aberto (`src/lib/pwaUpdate.ts`, espera digitação/janela aberta); mudança em `desktop/` exige baixar de novo.
- Pedido pelo QR da mesa (00055, 02/11): `#/mesa/<qr_token>` (`TableOrderPage`), RPC pública `create_table_qr_order` (abre comanda se a mesa estiver livre; limite 5 pedidos/10 min; `orders.source='QR'`). QR Codes e troca em Cardápio digital (`TableQrSection`, Master/Gerente).
- Abas do topo Sistema/WhatsApp (`TopTabs`, 02/11, layout do "Ponto Gestor"). Tela WhatsApp (`src/features/whatsapp`): conversas reais (`whatsapp_conversations`/`whatsapp_bot_messages`, leitura por consulta a cada poucos segundos; "não lida" fica no aparelho) e QR Code quando desconectado; `whatsapp-status` tem `action` status/connect/logout/send (só Master/Gerente; enviar pausa o robô). `whatsapp-bot` agora grava mensagens de todos os números, mas só responde conforme o modo. Visão geral: colunas Em preparo/Na brasa/Delivery em `LiveBoard`, sem dinheiro.
- PIX automático (00030, Mercado Pago): com `restaurant_settings.pix_auto_enabled`, pedido do cardápio por PIX nasce
  `AWAITING_PAYMENT` (estoque reservado, sem cupom nem produção). Edge Function `pix-mercadopago` (deploy `--no-verify-jwt`;
  secrets `MP_ACCESS_TOKEN`, `PIX_WEBHOOK_TOKEN`) gera o QR do pedido e, aprovado, chama `release_paid_delivery_order`
  (só service_role) → PREPARING + `enqueue_delivery_production`. "PIX recebido" manual também libera. Vence em
  `pix_auto_minutes` (`expire_unpaid_pix_orders`, devolve estoque). Ativação: `supabase/ATIVAR-PIX-MERCADOPAGO.bat`.
- printer-bridge: espeto "com acompanhamento" gera cópia do cupom para a COZINHA (`sideDishCopy`); delivery/retirada sai em UM cupom
  com o pedido inteiro, cliente, endereço e pagamento no setor principal (`deliveryPrintPlan` + `compactDeliveryTicket`, pedido do dono 02/11): bebida não sai à parte, cozinha mantém o dela em pedido com espeto; DELIVERY_SUMMARY dispensado (só com PRINT_DELIVERY_SUMMARY=true).
- Conta da mesa (00035): `request_bill` ("Pediu a conta") enfileira `kind=BILL` na CHURRASQUEIRA (GRILL) via `enqueue_bill_print`
  (itens agrupados, taxa, desconto, total, já pago, divisão por pessoa, PIX; "Não é documento fiscal"); botão "Imprimir conta" no
  caixa (`TableSettlementModal`) e "Imprimir conta de novo" no garçom (`WaiterViewTab`). Cupom em `billTicket` (printer-bridge/tickets.js).
- Impressão: modelos estilo Anota AI ("Produção" e "Completo") configuráveis em Configurações → Modelos de cupom (`restaurant_settings.print_templates`); etiqueta de delivery com dados do cliente.

- Cardápio (02/11): "X" e "X com acompanhamento" viram um card com as duas opções (`comboOf` em `PublicMenuApp`, regra pelo nome); bebidas em Sem álcool/Cervejas/Drinks e doses por nome (`categoryOf`). Folha do garçom: ponto sem pré-seleção, arroz obrigatório no combo e só de `daily_rice_flavors`, `OptionGroup`. Loja fechada não mostra "Esgotado".

- Dados da loja (nome, CNPJ, endereço, telefone, chave PIX) vêm SEMPRE de `restaurant_settings`; nada de valores de exemplo
  no código (sem chave PIX não gera QR Code). Telas ficam dentro de `ErrorBoundary` (uma tela quebrada não derruba o sistema).

- Pagamento dos motoboys (03/11, `DriverPayoutsView` + `driverPayouts.ts`, testado): soma cada entrega concluida por motoboy (taxa do pedido, ou valor combinado em Valores do pagamento; fixo uma vez por turno). `Pagar` grava em `driver_payouts` uma linha por turno, com as entregas quitadas em `notes` (JSON `order_ids`), sem migracao.
- Instalador do programa: gerar sempre completo (`npx electron-builder --win nsis`, nunca `--prepackaged`, que sai sem a logo). electron-builder fica na 25.1.8 (a 26 travou baixando icones).

- Primeira abertura do cardapio (03/11): telas do cliente (`isPublicRoute`) nao registram service worker nem recarregam; `index.html` ja busca produtos e categorias (`takeMenuPreload`) e o plugin `cardapio-modulepreload` baixa os arquivos do cardapio junto com o principal. No painel, a primeira instalacao do SW nao recarrega.
- Rascunho do garçom (03/11): fica no aparelho, ligado à comanda (`bindCartToTab` em `useCartStore`); rascunho de comanda anterior da mesa é descartado ao abrir a mesa. Botão Trocar só usa `ItemSwapModal`, sem aviso para escolher no cardápio (o item antigo não era cancelado); na troca nenhum ponto vem marcado e Completo exige o arroz (um só para toda a quantidade, porque a troca grava uma linha).
- Repaginação visual (20/11, etapas 1–5): regras em `docs/padrao-visual.md` (botões por cor/uso, `.choice`, `SectionTabs` para seções, `FilterChip` para filtros, etiquetas sem borda, letra mínima 12 px). Salão: `TableCard` com tempo aberto + mapa compacto de livres; pedido no computador em duas colunas (`WaiterOrderPad` com `dedicated=false`); churrasqueira com cartões abertos; Caixa "Receber" → "Encerrar".
- Entrada/Saída no Financeiro (24/11, `MovementDialog`, sem migração): dinheiro que já entrou/saiu vira `finance_entries` quitada (`paid_at` = momento; data passada = meio-dia). `financeEntriesApi.save` agora grava a baixa (a RPC `save_finance_entry` ignorava "Já está paga": chama `set_finance_paid` e acerta `paid_at`/`shift_id` direto na tabela, RLS Master/Gerente). Em dinheiro com turno aberto, "Saiu/Entrou na gaveta" grava `shift_id` e o fechamento do turno e o relatório de turnos usam `drawerMovements` (fundo + vendas em dinheiro + entradas − saídas). "Retirada do dono" não é despesa no lucro; "Aporte do dono" não é venda.
- Consumo local (28/11, 00074): "Consumir no local" do cardápio NÃO pede mais número de mesa. RPC pública `create_local_order` (nome + WhatsApp) abre comanda numa "mesa" interna nº 900+ (criada sozinha; mesmo WhatsApp com comanda aberta no turno pede de novo nela; WhatsApp fica em `tabs.notes`). Regra pelo número em `src/lib/localTables.ts` (`isLocalTable`, `tableShortLabel`): fora do salão, aba "Consumo local" no Salão (computador) e "Local" no garçom; a equipe acrescenta itens/cobra como numa mesa e pode passar para uma mesa de verdade. Cupom sai "CONSUMO LOCAL" com o nome (printer-bridge, `isLocalTableJob`). Sem a 00074 no banco o cardápio cai no fluxo antigo (Delivery, pickup com nota CONSUMIR NO LOCAL).
- Fechamento do turno (03/12, pedido do dono): comandas ainda abertas NÃO bloqueiam mais; ao "Encerrar turno" o que falta em cada uma entra como PIX (nota "Fechamento automático do turno") e ela é encerrada (`settleOpenTabsWithPix` em `useTableStore`, usado por `ShiftCloseModal`).
- Mesa só fecha no caixa (11/12, pedido do dono): garçom pede/imprime a conta, mas não recebe nem encerra. `canCloseTabs` (`src/lib/tabPermissions.ts`, MASTER/GERENTE/CAIXA) e, no celular do garçom (`dedicated`), nenhum perfil vê "Receber e encerrar". Banco: 00076 tirou GARCOM de `close_tab_with_payment` (aplicada em 11/12).
- Garçom em cada pedido e "Recebi o pagamento" (12/12, pedido do dono, 00077 aplicada em 12/12): quem lançou = `orders.created_by` (já gravado por `create_order_atomic`; cupom de produção já saía com ele), mostrado em `TabItemsPanel`, `TableDrawer`, `TableSettlementModal` e na auditoria de item cancelado ("lançado por"); nomes via `src/lib/staffNames.ts` (`useStaffNameMap`, pedido `source='QR'` = "Cliente (cardápio)"). Garçom marca "Recebi o pagamento" (`WaiterReceivePaymentSheet`, RPC `mark_tab_payment_received`/`undo_tab_payment_received`): grava `tabs.payment_received_*`, mesa vai para `AGUARDANDO_CONTA` e aparece "Em fechamento — nome" (celular: "Fechando" + "Lucas recebeu"); NÃO encerra nem lança pagamento. Caixa vê quem recebeu, forma já marcada, nota "Recebido pelo garçom X" no pagamento; ao encerrar, gatilho grava `MESA_ENCERRADA_RECEBIDA_GARCOM` em `audit_logs`; reabrir limpa. Relatórios → Garçons: "Recebido pelos garçons".
- Quem pediu a conta (12/12, pedido do dono, 00078): `request_bill` grava `tabs.bill_requested_by/at` + `audit_logs` `PEDIU_CONTA` (reabrir limpa). Aparece como "Conta pedida — Lucas" (Salão, caixa), "Lucas pediu" (celular) e `billRequestSummary`. Caixa → Encerradas mostra a história (`closedTabHistory`): conta pedida por, recebido por (garçom ou quem lançou o pagamento), encerrada por.
- Aviso de sem conexão (12/12, depois do PC da loja perder a internet às 22:28 de 11/12 e a tela "sumir com as mesas"): `useConnectionStore` (falha seguida do servidor em `hydrateAll`/`pollOperationalDelta`, `connectionProblem` testado) + `ConnectionBanner` no topo do painel e do garçom (8 s de tolerância, botão "Tentar de novo"). Com o banco, `tables` começa vazio (as 60 de exemplo ficam só na demonstração) e o Salão diz "Carregando as mesas…"/"Sem conexão com o servidor" até as mesas chegarem.
- Combo que zerou fica com `available=false` no banco e a abertura do turno so libera o espeto contado: no garcom, combo com saldo vale pelo saldo (`getProductAvailability`).

- Notas fiscais (19/12, só no Sanduba do Del; `tabsForRole` esconde na Sabor da Carne): tela `FiscalNotesView` + `src/features/fiscal/fiscalSales.ts` (testado), uma linha por VENDA (mesa encerrada com pagamento ou pedido de delivery), seleção em lote, conferência de pendências e planilha. NÃO emite: falta emissor/SEFAZ, certificado guardado com segurança, configuração fiscal no banco (hoje `localStorage`, por aparelho), tabela de notas e débito/crédito no cartão do delivery. O cliente emite hoje por outro sistema: não reutilizar a numeração.

- Pagamento online do Sanduba do Del (19/12, pedido do dono): com `pix_auto_enabled` ligado no schema pontox, PIX e `CARTAO_ONLINE` nascem `AWAITING_PAYMENT` e só vão para a produção quando o Mercado Pago confirma (Edge Function `pagamento-online`, `--no-verify-jwt`, RPC `release_online_payment` só service_role; cartão = Checkout Pro, grava CREDITO/DEBITO). Dinheiro segue direto; maquininha recusada. Equipe não libera na mão; cancelado + pago = aviso de devolver no Delivery. Banco: `supabase/pontox/001_pagamento_online.sql` (só pontox; aplicado em 19/12 com autorização do dono; função publicada). Chave: `supabase/ATIVAR-PAGAMENTO-SANDUBA.bat` (secrets `SANDUBA_MP_ACCESS_TOKEN`, `SANDUBA_MP_WEBHOOK_TOKEN`), depois ligar em Configurações → Pagamentos (`OnlinePaymentCard`). A `pix-mercadopago` é da Sabor da Carne.

- Fidelidade do Sanduba do Del (20/12, pedido do Gardel; `supabase/pontox/002_fidelidade.sql` aplicada em 20/12; só pontox; desde 21/12 é a segunda aba da tela Clientes): cliente = WhatsApp do pedido; cartão de 20 compras (5ª batata, 10ª 30%, 20ª 50% em lanches marcados em Regras), cashback 1% com validade, quarta/quinta em dobro, 1 compra por dia; só conta entregue ou pago. Conta toda em `src/features/loyalty/loyalty.ts` (testada); banco guarda só `restaurant_settings.loyalty` e `loyalty_redemptions` (equipe clica "Usar"; o cardápio NÃO desconta sozinho ainda). Cardápio mostra o cartão ao digitar o WhatsApp (`LoyaltyNotice`, RPC pública `get_loyalty_card`). Site do Sanduba: https://sandubadodel.pontopdv.tech.

- Clientes do Sanduba do Del (21/12, `supabase/pontox/003_clientes.sql`, só pontox, aba `customers` para Master/Gerente/Caixa): `pontox.customers` guarda a base do sistema antigo (5.555 clientes importados das planilhas de 20/12; quantidade de pedidos e última compra) e `src/features/customers/customers.ts` (testado) soma os pedidos novos pelo WhatsApp e separa ativo (até 30 dias), inativo e em potencial. Pontos e cashback antigos NÃO vieram nas planilhas: aparecem "A importar"; nunca usar quantidade de pedidos como pontos. Dados de clientes nunca vão para o GitHub (público); `demoCustomers.ts` é fictício.
- Impressão do Sanduba com acesso restrito (21/12, `supabase/pontox/004_impressora.sql`, aplicada): usuário `impressora@sandubadodel.local`, papel `printer_pontox` (só fila, configurações e delivery do pontox). No PC do cliente NUNCA vai a `SUPABASE_SERVICE_ROLE_KEY`. Kit do pendrive: pasta "Sanduba do Del" com `INSTALAR.bat` (copia para `C:\SandubaDoDel`, Node incluso, atalho do Chrome).
- Equipe do Sanduba (21/12): `manage-staff` recebe `loja: 'pontox'` (o app envia quando `DB_SCHEMA` não é public) e exige Master/Gerente daquela loja; login novo leva `user_metadata.sistema='pontox'`, senão a trigger cria o perfil na Sabor da Carne (foi o caso do operador, criado fora da tela). Teste `manage_staff_lojas.test.ts`.
- Pedido do cardápio no quadro (21/12): além do tempo real, `pollDeliveryOrders` confere a cada 5 s (só id/versão) e traz o que faltou; antes, aviso perdido só aparecia ao recarregar. No Sanduba o cartão do `LiveBoard` tem "Pedido pronto" e o cliente vê a etapa "Pronto" também na entrega (`buildSteps` em `OrderStatusView`); na Sabor da Carne a entrega segue "Em preparo" até sair.
- Quadro de pedidos do Sanduba (21/12, pedido do dono, modelo do sistema antigo com cara própria): `src/features/orders` (`orderBoard.ts` testado, `SandubaBoard` na Visão geral, `BoardColumn`). Em produção (petróleo) → "Mandar para entrega" (`sendLabel`; mesa: "Pronto para servir"; "Saiu para entrega" não pergunta o entregador) → Prontos para entrega (roxo); Mesas em grafite. Quem saiu NÃO muda de lugar: fica no roxo até "Confirmar entrega" (`isReadyColumn`; `createTapGuard` ignora clique repetido, que encerrava entrega sem querer). A aba Delivery abre no mesmo quadro (produção e prontos + "Finalizar os que saíram"). Os 4 números da Visão geral saíram só no Sanduba; dinheiro só na aba Delivery. `LiveBoard` escolhe o quadro pela marca; Sabor da Carne não muda.
- Cupom de delivery do Sanduba (21/12, foto do dono): `brandedDeliveryTicket` segue a ORDEM do sistema antigo (PARA ENTREGA, previsão, Pedido grande, Itens com preço, Cliente, Pagamento, "Não cobrar"/"Cobrar do cliente"), mas com a cara da loja (logo, faixas pretas, agradecimento; o dono não quer cópia); cozinha, conferência e via do motoboy saem iguais. Aviso BEBIDA substitui o carimbo (nome, observação ou descrição do combo). Só com LOGO_FILE; Sabor da Carne não muda. Prévia: `node printer-bridge/tools/preview-ticket.mjs saida.png [dinheiro]`.
- Pizza por tamanho no Sanduba (22/12, pedido do dono, `supabase/pontox/005_pizza_tamanhos.sql`, só pontox): tamanhos, máximo de sabores e preço por grupo em `restaurant_settings.pizza_sizes` (Configurações → Loja → Pizzas; Fatia usa o preço do produto; desde a `006_pizza_preco_por_sabor.sql` a chave de `prices` pode ser o id do produto, que vale mais que o da categoria; sem nenhum dos dois não é vendido no tamanho). Regra em `src/lib/pizza.ts` (testada) IGUAL à do banco `pontox.pizza_item`, que calcula nome e preço (vale o sabor mais caro). Janela única `PizzaSheet` (cardápio, QR da mesa, garçom, caixa); o item da sacola leva `product.pizza`. O nome gravado é `Pizza Família: A + B + C` e o cupom (`pizzaParts` em `printer-bridge/src/tickets.js`) separa em tamanho + `1/3 SABOR` por linha: não mudar esse formato. Sem a 005 no banco, a pizza segue com preço único.
- Emissão de NFC-e do Sanduba pela Notaas (22/12, pedido do dono; `supabase/pontox/007_notas_fiscais.sql` aplicada, só pontox): individual e em lote na tela Notas fiscais. Edge Function `nota-fiscal` (com JWT, secret `SANDUBA_NOTAAS_KEY`, ativação `supabase/ATIVAR-NOTA-FISCAL-SANDUBA.bat`) lê a venda no banco, monta a nota (`logic.ts`, testada) e grava em `fiscal_notes` (só o servidor grava; índice único impede duas notas valendo para a mesma venda; o id da linha é a Idempotency-Key). Códigos de imposto, série e modo em `fiscal_config` (RPC `save_fiscal_config`, só MASTER). Começa em modo TESTE; "valendo" exige a conferência do contador. Certificado e senha ficam SÓ na Notaas. A nota sai com a data da emissão; entrega exige CPF, a não ser que o contador libere "venda no balcão".
- Excluir venda do delivery no Financeiro (22/12, `supabase/pontox/008_excluir_venda_entregue.sql`, só pontox por decisão do dono): pedido ENTREGUE conta como venda mesmo sem `paid_at`; `void_sale` agora o anula (CANCELLED, sem estoque nem WhatsApp). Na Sabor da Carne o defeito continua (recusa com "ainda não pago").
- Cardápio digital do Sanduba repaginado (23/12, pedido do dono, só pontox; a Sabor da Carne não muda): telas em `src/features/delivery/sanduba` (vinho/marfim/dourado, tudo em `.sdel`, fonte Gloock nos títulos); a lógica (estoque, preço, envio, histórico) continua em `PublicMenuApp`, que troca só a tela pela marca. Finalização em UMA página também no celular (`checkout`). Foto borrada não aparece: `LOW_RES_PHOTOS` em `art.ts` manda o item para a lista de texto; trocou o arquivo em `public/menu-sanduba`, tirar da lista (teste `sanduba_menu` cobra). Foto enviada pelo painel aparece sozinha. Pizzas usam recorte redondo em `public/menu-sanduba/pizza` (e `s/`), que também monta a pizza por sabor; sem recorte, vale a foto em círculo ou a massa desenhada. Acompanhamento com desenho por etapa (`scenes.ts`, `SandubaOrderStatus`), também em `#/pedido`. Pedido pelo QR da mesa (`TableOrderPage`) segue com o visual antigo, só a janela da pizza é a nova.
- Cardápio do Sanduba igual ao do Anota AI (23/12, supabase/pontox/010_cardapio_do_anota.sql aplicada; cópia anterior em udit_logs, action CARDAPIO_ANTES_DO_ANOTA): preço de cada pizza por tamanho, descrições reais e categorias novas (Hot Dogs a Sorvetes). Opção à escolha fica na descrição (Sabores: A, B ou, nos combos, Bebida: A, B; productFlavors/choiceLabel), também no QR da mesa do Sanduba. Sabor esgotado = tirar da descrição. Lista completa lida no Anota em importar-anota/, fora do repositório.
- Cupom do Sanduba (23/12, modelo aprovado pelo dono; substitui o de 21/12, só com LOGO_FILE): `brandedKitchenTicket` (todo ORDER: mesa, consumo local, retirada, entrega; só itens, PONTO e OBS, sem preço nem endereço) e `brandedCustomerTicket` (conferência e via do motoboy: cliente, endereço, complemento, referência, recado em moldura, COBRAR/JÁ PAGO, itens, QR Code do Google Maps). O ponto sai sempre (o modelo padrão da cozinha vinha com ele desligado). Site: Complemento, Ponto de referência (`address_reference`) e Recado para o entregador (`notes`, só entrega; não vai para a cozinha). Sabor da Carne continua igual byte a byte. ATENÇÃO: push em `printer-bridge/` atualiza sozinho os PCs das duas lojas em ~3 min.
- Adicionais pagos do Sanduba (23/12, `supabase/pontox/011_adicionais.sql`, só pontox): `restaurant_settings.menu_extras` = `{products, items}` (Configurações → Loja → Adicionais; lista única, itens marcados um a um como no Anota AI, até 10 por item, pizza não usa). Regra em `src/lib/extras.ts` (testada) IGUAL à do banco `pontox.extras_item`, que calcula nome e preço. O item da sacola leva `product.extras` e o nome gravado é `Texas (+ Bacon, 2x Ovo)`: site (`splitExtras`) e cupom (`extraParts` em `tickets.js`) leem esse formato, não mudar. Relatório de produtos soma com e sem adicional juntos. Falta: leite em pó no suco (+2), que pediria lista por item.
- Folga (23/12): Sabor da Carne fecha na quarta, Sanduba na QUINTA, das 18h às 23h30 (`CLOSED_WEEKDAY`/`CLOSES_AT` em `src/lib/storeHours.ts`; banco: `pontox.delivery_hours_open` e `enforce_delivery_hours`, `supabase/pontox/012_horario_minimo_cartao.sql`). Sabor da Carne 18h–23h. A mesma 012: pedido mínimo de entrega (`restaurant_settings.min_delivery_order`, R$ 16, só produtos; `MinOrderCard` em Configurações → Delivery) e cartão na entrega (maquininha) aceito de novo junto com o pagamento online.
- Publicar o Sanduba com a árvore suja: conferir se a mudança alheia já está no ar; se não, publicar de uma cópia limpa (`git worktree`), como em 23/12.
- Site preso na logo depois de publicar (23/12): arquivo que ainda não tinha chegado ao servidor voltava como a página inicial com cache de 1 ano (`/assets/*` immutable + SPA) e o aparelho ficava travado mesmo recarregando. Agora `cloudflare/worker.js` (só roda no que não é arquivo publicado) devolve 404 `no-store`; os arquivos ganharam o prefixo `v2-` (`vite.config.ts`) para largar os guardados errados; `index.html` e `ErrorBoundary` tentam de novo sozinhos. Publicar com `wrangler deploy -c wrangler.jsonc` ou `-c wrangler.pontox.jsonc` (o plugin da Cloudflare saiu do Vite). A abertura do Sanduba (index.html) e o `BrandLoader` têm o mesmo desenho e seguem o mesmo relógio (`startTime = 0`): mudar os dois juntos.
- Área do garçom como aplicativo (23/12, dono reclamou do menu de baixo travando no iPhone): `.waiter-shell` trava a página e só `#waiter-content` (`.waiter-scroll`) rola; NÃO usar `window.scrollTo` nem mexer em posição durante a rolagem ali. Pedido do garçom passa por `src/lib/orderOutbox.ts` (testado): fica guardado no aparelho até o banco confirmar, insiste ~10 min com a mesma chave de idempotência, termina ao reabrir a tela (até 15 min; mais velho volta ao carrinho) e "Pedido enviado" só aparece depois da confirmação. Master e Gerente entram pela aba Garçom (`canUseWaiterArea`). No Sanduba (`locked` = `dedicated` + pontox, pedido do dono) o celular só abre mesa, lança, pede/imprime a conta e marca "Recebi o pagamento": sem trocar/excluir/reenviar item lançado nem trocar de mesa (só no computador); antes de enviar, edita à vontade.
- Pagamento parcial (23/12, pedido do dono): conta única em `src/lib/tabBalance.ts` (já pago / falta / por pessoa sobre a conta inteira). Painel: `Pagar parte` em `TableSettlementModal` (valor, por pessoa ou por item) e `Falta R$` nos cartões. Celular do garçom, só Sanduba: `Receber pagamento` → `Só uma parte` grava em `payments` na hora com o nome dele (mesa segue aberta; tudo que falta = `Recebi o pagamento`, caixa encerra). Perfil Garçom depende de `supabase/pontox/013_pagamento_parcial_garcom.sql` (limita ao que falta; remover pagamento e encerrar só no caixa).
- E-mail único para todos os garçons (23/12, também no Sanduba): `manage-staff` cria `email+nome@` por pessoa e a entrada pede o nome (`src/lib/waiterLogins.ts`, testado). Se o e-mail for o mesmo do dono, os nomes aparecem mesmo com um garçom só, e "Dono ou gerente" é a última opção.
- Menu lateral: largura única em `--sidebar-width` (`src/index.css`, 200px desde 21/12).

## Chaves e credenciais — NÃO pedir ao usuário
Antes de pedir qualquer chave, procurar nos lugares abaixo e verificar o login. Nunca mostrar valores no chat, em código ou em commits.
- **Vercel (site)**: chaves de deploy e variáveis do site ficam NA VERCEL (projeto `espetaria`, conta `guigos191-1905`):
  `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Login da CLI salvo neste PC → verificar com `npx vercel@latest whoami`.
  Ligação da pasta ao projeto: `.vercel/project.json`. Ver variáveis: `npx vercel@latest env ls`.
- **Supabase CLI**: login salvo neste PC → verificar com `npx supabase projects list`. Project ref `byamgmjeqawznkagouwd`
  (está em `supabase/ativar-*.ps1`).
- **Segredos das Edge Functions** (ficam no Supabase, `npx supabase secrets list --project-ref byamgmjeqawznkagouwd`):
  `GEMINI_API_KEY`, `GEMINI_MODEL`, `WHATSAPP_BOT_TOKEN`, `WHATSAPP_PROVIDER`, `ZAPI_INSTANCE_ID`, `ZAPI_CLIENT_TOKEN`,
  `EVOLUTION_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE`, `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`,
  `MP_ACCESS_TOKEN`, `MP_PAYER_EMAIL`, `PIX_WEBHOOK_TOKEN`, `ALLOWED_ORIGIN`, `APP_URL`
  (`SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` o Supabase injeta sozinho).
- **printer-bridge/.env** (só no PC da loja): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PRINT_MODE`, `PRINTER_GRILL`,
  `PRINTER_KITCHEN`, `PRINTER_BAR`, `PRINTER_CASHIER`, `PAPER_COLUMNS`, `RESTAURANT_NAME`, `BEEP_ON_ORDER`,
  `PRINT_TIMEOUT_MS`, `POLL_INTERVAL_MS`, `OUTPUT_DIR`, `WORKER_NAME`, `PORT` (modelo em `printer-bridge/.env.example`).
- **.env.demo** (raiz): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` — usado só pelo modo demonstração (`--mode demo`).
- **GitHub**: `gh` logado na conta `Guix1906` (verificar `gh auth status`). Repositório: **https://github.com/Guix1906/Espetaria**
  (público, branch `main`, remoto `origin` em `Espetaria-main/`). Para subir: `git add -A; git commit -m "..."; git push`.
- `.gitignore` cobre `.env*`, `.vercel` e `printer-bridge/.env`; `.vercelignore` impede enviar `.env*`, `supabase/` e `printer-bridge/`.

## Ferramentas
Node está em `C:\Program Files\nodejs` (já no PATH). Git e gh ficam em `C:\Users\guigo\devtools`. No PowerShell:
`$env:Path = "C:\Users\guigo\devtools\git\cmd;C:\Users\guigo\devtools\gh\bin;C:\Program Files\nodejs;$env:Path"`
Vercel e Supabase CLI rodam via `npx` (`npx vercel@latest`, `npx supabase`).

## Deploy (o Claude faz sozinho depois de cada alteração)
1. `npx tsc --noEmit -p .` · `npx vitest run` · `npx vite build` (build normal, nunca `--mode demo`). Só publicar se tudo passar.
2. `npm run deploy` (Cloudflare, publica direto em produção → https://sabordacarne.pontopdv.tech).
3. Conferir no navegador (o app é PWA: se aparecer versão antiga, limpar service worker/cache da aba).
- Edge Functions (quando mudarem): `npx supabase functions deploy <nome> --project-ref byamgmjeqawznkagouwd`
  (`whatsapp-dispatch`, `whatsapp-bot` e `pix-mercadopago` com `--no-verify-jwt`).
- Migrações SQL novas: o DONO roda no SQL Editor do Supabase; avisar antes de publicar código que depende delas.

## Arquivos com segredo (não commitar nem publicar)
- `printer-bridge/.env` — `SUPABASE_SERVICE_ROLE_KEY` e IPs das impressoras.

## Atenção ao editar no Windows
- Cópia em dia desde 01/11: `C:\Users\guigo\OneDrive\Documentos\Espetaria\Espetaria-main`. `C:\Projetos\Espetaria` está 36+ commits atrás; não publicar de lá. `Set-Content` que falha pode deixar o arquivo VAZIO — preferir as ferramentas de edição ou `[IO.File]::WriteAllText` e conferir arquivos com 0 bytes depois.
- Arquivos têm mistura de quebras de linha LF/CRLF; considerar isso em substituições de texto.

## Situação em 11/10/2026
- Produção: projeto Vercel `espetaria`, endereço atual **https://sabordacarne.vercel.app** (o antigo espetaria-red também aponta para ele). Código no GitHub (https://github.com/Guix1906/Espetaria); deploy continua pela CLI da Vercel.
- Migrações 00001–00025 aplicadas no banco de produção (00024 e 00025 rodadas pelo dono em 11/10).
  00028 (12/10, inclui o que 00026/00027 fazem) precisa ser rodada ANTES de publicar o site novo.
  00031 (15/10, espeto com acompanhamento baixa espeto + arroz) rodada pelo dono em 15/10.
  00032 (15/10, `delete_print_jobs`: excluir cupons em Configurações → Fila de impressão) rodada pelo dono e publicada em 15/10.
  00033 (17/10, `products.low_stock_threshold` + `restaurant_settings.delivery_eta/pickup_eta` e view pública) PRECISA ser rodada pelo dono.
  O site já funciona sem ela: só o limite de estoque baixo e os tempos de entrega não salvam no banco (aparece aviso).
  Arquivo único para aplicar: `supabase/APLICAR_00017_a_00023.sql` (tudo idempotente).
- A 00019 ORIGINAL (de outra sessão) convertia `updated_by` para UUID e status/forma de pagamento do delivery para ENUM, e tirava `delivery_orders` do Realtime — isso quebraria 12 funções (abrir mesa, pedido, cancelar, conta, turno, excluir comanda, delivery). Foi reescrita mantendo só o seguro; a 00023 desfaz caso a antiga tenha rodado. NÃO reintroduzir essas conversões sem reescrever todas as funções que gravam `updated_by = v_uid::TEXT`.
- O código depende das RPCs da 00017 (financeiro e produtos), da 00020 (`driver_payouts`), 00021 (mesas) e 00022 (bairros).
- Endereço do cardápio: **/cardapio** (rewrite em `vercel.json`; `#/cardapio` antigo continua). Cancelar delivery: `useCancelDeliveryOrder`
  (painel Delivery e janela de acompanhamento, só equipe logada).
- Cardápio público lê `restaurant_settings_public` sem login, com reserva para a tabela.
- Impressoras da loja ainda em teste (Anota AI continua oficial; não alterar a configuração das impressoras de lá).
- Ponto X (13/12, demonstração de outro restaurante, mesmo banco): schema `pontox` criado a partir das migrações 00001–00078 (`public.` → `pontox.`; gatilho de `auth.users` e cron ignorados), exposto na Data API. Site `https://pontox.pontopdv.tech` (worker `ponto-x`, `wrangler.pontox.jsonc`), publicar com `npm run deploy:pontox` (usa `.env.pontox.local`: `VITE_DB_SCHEMA=pontox`, `VITE_BRAND=pontox`). Código: `DB_SCHEMA` em `src/lib/supabase.ts` (Realtime também), marca em `src/lib/brand.ts` (nome, logo, frase, cores vermelho/preto via `html[data-brand=pontox]`). Cardápio digital do Ponto X mostra só `Carnes` (`pontox.get_public_menu`); abas = grupos cadastrados (`groupOrder`). Logins demo com `raw_user_meta_data.sistema='pontox'` (não viram perfil da Sabor da Carne). Migração nova da Sabor da Carne NÃO chega no pontox sozinha.
