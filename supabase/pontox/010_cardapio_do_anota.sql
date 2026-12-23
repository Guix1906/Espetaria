-- Cardápio do Sanduba igual ao do Anota AI (23/12, pedido do dono): preço de cada pizza por tamanho,
-- o que vem em cada item e o que faltava (hot dogs, refeições, massas, bebidas, picolés e sorvetes).
-- Sabor/bebida à escolha fica na descrição ("Sabores: A, B" ou "Bebida: A, B"): o sistema vira botões.
-- Sabor esgotado no Anota ficou de fora da lista; para voltar, é só escrever na descrição do produto.
-- Bloco único: nome que não existir desfaz tudo. A cópia do que havia antes fica em audit_logs (CARDAPIO_ANTES_DO_ANOTA).
do $$
declare
  r record; v_id uuid; v_sizes jsonb; v_n int; v_cat uuid;
  v_labels text[] := array['pequena', 'media', 'grande', 'familia', 'trem'];
begin
  if exists (select 1 from pontox.audit_logs where action = 'CARDAPIO_ANTES_DO_ANOTA') then
    raise exception 'Este arquivo já foi aplicado.';
  end if;
  insert into pontox.audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
  select null, null, 'CARDAPIO_ANTES_DO_ANOTA', 'products', '2026-12-23', jsonb_build_object(
    'products', (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'description', description, 'price', price, 'active', active, 'available', available)) from pontox.products),
    'pizza_sizes', (select pizza_sizes from pontox.restaurant_settings limit 1));

  /* 1. Pizzas: pequena, média, grande, família, trem (a fatia usa o preço do produto) */
  select pizza_sizes into v_sizes from pontox.restaurant_settings limit 1;
  for r in select * from (values
    ('Alcatra com Fritas',        array[50, 60, 70, 85, 180]), ('À Moda do Del',             array[50, 60, 70, 80, 190]),
    ('Churrasco',                 array[50, 60, 70, 85, 180]), ('Pizza de Camarão',          array[55, 65, 85, 95, 200]),
    ('Quatro Queijos',            array[45, 55, 65, 80, 160]), ('Calabresa à Moda Paulista', array[50, 55, 67, 80, 190]),
    ('Pizza Cremosa',             array[45, 55, 65, 75, 150]), ('Frango com Catupiry',       array[40, 45, 57, 70, 145]),
    ('Frango com Cheddar',        array[40, 45, 57, 70, 160]), ('Calabresa',                 array[40, 45, 60, 70, 145]),
    ('Portuguesa',                array[40, 45, 60, 70, 145]), ('Pizza Lagopedrense (Mista)', array[40, 45, 60, 70, 150]),
    ('Calabresa Picante',         array[40, 45, 60, 70, 160]), ('Moema',                     array[40, 50, 62, 75, 150]),
    ('Crocante',                  array[40, 45, 65, 75, 150]), ('Mussarela',                 array[40, 45, 55, 65, 140]),
    ('Chocolate com Banana',      array[45, 55, 65, 80, 165]), ('Chocolate com Coco Ralado', array[45, 55, 65, 80, 160]),
    ('Pizza de Abacaxi',          array[40, 50, 60, 80, 150]), ('Pizza de Banana',           array[40, 50, 60, 80, 150])
  ) as t(nome, precos) loop
    select p.id into strict v_id from pontox.products p join pontox.categories c on c.id = p.category_id where p.name = r.nome and c.name ilike 'pizza%';
    for i in 1..5 loop
      select ord - 1 into strict v_n from jsonb_array_elements(v_sizes) with ordinality as s(v, ord) where s.v->>'id' = v_labels[i];
      v_sizes := jsonb_set(v_sizes, array[v_n::text, 'prices', v_id::text], to_jsonb(r.precos[i]));
    end loop;
  end loop;
  update pontox.restaurant_settings set pizza_sizes = v_sizes;

  /* 2. O que vem em cada item */
  for r in select * from (values
    ('Pizzas Premium', 'Alcatra com Fritas', 'Massa semi-italiana, molho, mussarela, alcatra e batata frita.'),
    ('Pizzas Premium', 'À Moda do Del', 'Massa semi-italiana, molho, mussarela, bacon, salsinha, calabresa, cream cheese, tomate, cebola, orégano, parmesão e pimenta calabresa.'),
    ('Pizzas Premium', 'Churrasco', 'Massa semi-italiana, molho, mussarela, churrasco, chimichurri e abacaxi.'),
    ('Pizzas Premium', 'Quatro Queijos', 'Massa semi-italiana, molho e quatro queijos.'),
    ('Pizzas Premium', 'Calabresa à Moda Paulista', 'Sem queijo. Massa semi-italiana, molho artesanal de tomate, muita calabresa fatiada, muita cebola fatiada, azeitonas e orégano.'),
    ('Pizzas Premium', 'Pizza Cremosa', 'Massa semi-italiana, molho artesanal, mussarela, cream cheese e presunto.'),
    ('Pizzas Tradicionais', 'Frango com Catupiry', 'Massa semi-italiana, molho artesanal, mussarela, frango, catupiry, azeitona e orégano.'),
    ('Pizzas Tradicionais', 'Frango com Cheddar', 'Massa semi-italiana, molho artesanal, mussarela, frango, cheddar, azeitona e orégano.'),
    ('Pizzas Tradicionais', 'Calabresa', 'Massa semi-italiana, molho artesanal, mussarela, calabresa, cebola, azeitona e orégano.'),
    ('Pizzas Tradicionais', 'Portuguesa', 'Massa semi-italiana, molho, mussarela, ovo, tomate e cebola.'),
    ('Pizzas Tradicionais', 'Pizza Lagopedrense (Mista)', 'Molho artesanal, mussarela, presunto, milho, ervilha, calabresa, azeitona e orégano.'),
    ('Pizzas Tradicionais', 'Calabresa Picante', 'Massa semi-italiana, molho artesanal, mussarela, calabresa, pimenta calabresa, cebola, azeitona e orégano.'),
    ('Pizzas Tradicionais', 'Moema', 'Massa semi-italiana, molho, queijo, bacon e azeitona.'),
    ('Pizzas Tradicionais', 'Crocante', 'Massa semi-italiana, molho, queijo, bacon, batata palha e milho.'),
    ('Pizzas Tradicionais', 'Mussarela', 'Massa semi-italiana, molho artesanal, mussarela, azeitona, tomate e orégano.'),
    ('Pizzas Doces', 'Chocolate com Banana', 'Massa semi-italiana, mussarela, chocolate e banana.'),
    ('Pizzas Doces', 'Chocolate com Coco Ralado', 'Massa semi-italiana, mussarela, chocolate e coco ralado.'),
    ('Pizzas Doces', 'Pizza de Abacaxi', 'Molho, mussarela e abacaxi.'),
    ('Pizzas Doces', 'Pizza de Banana', 'Molho, mussarela e banana caramelizada.'),
    ('Hambúrgueres', 'Sucesso', 'Pão de hambúrguer, carne, molho e queijo.'),
    ('Hambúrgueres', 'Tradicional', 'Pão, salada, carne (gado ou frango), molho especial, ovo e queijo coalho.'),
    ('Hambúrgueres', 'Hambúrguer + Alcatra', 'Pão de batata, salada (alface, tomate e cenoura) e alcatra.'),
    ('Hambúrgueres', 'Hambúrguer + Picanha', 'Pão, carne de picanha, salada, queijo coalho e molho especial.'),
    ('Hambúrgueres', 'Texas', 'Pão, 2 carnes, ovo, bacon, molho especial e queijo coalho.'),
    ('Hambúrgueres', 'Mega', 'Pão, 2 carnes, ovos, bacon, calabresa, molho especial, salada e queijo coalho.'),
    ('Hambúrgueres', 'Costela', 'Pão de batata, carne de costela 180 g, cebola empanada, molho especial, cheddar, queijo coalho e tomate.'),
    ('Hambúrgueres', 'Super Cheddar', 'Pão, carne 200 g, cheddar, bacon e molho especial.'),
    ('Hambúrgueres', 'Mini Burguer', 'Pão, carne, molho e queijo. Pedido mínimo de 3 unidades.'),
    ('Hambúrgueres Especiais', 'Super Calabresa', 'Pão, carne, molho, calabresa, cebola e queijo coalho.'),
    ('Hambúrgueres Especiais', 'Meu Tudão', 'Pão, 3 carnes, molho, bacon, ovo, calabresa, cebola, tomate, alface, milho verde, batata palha e maionese caseira.'),
    ('Hambúrgueres Especiais', 'Meu Tudinho', 'Pão, 2 carnes, molho, bacon, ovo, calabresa, cebola, tomate, alface, milho verde, batata palha e maionese caseira.'),
    ('Hambúrgueres Especiais', 'Delícia', 'Pão, 1 carne, mussarela, queijo coalho banhado no mel, bacon, banana e molho.'),
    ('Hambúrgueres Especiais', 'Quarteirola', 'Pão de batata, 2 blends de 100 g, queijo coalho, picles, cebola picada e molho tasty quarteirola.'),
    ('Hambúrgueres Especiais', 'Tropical', 'Pão de batata, purê, carne de 150 g, cebola, cheddar e banana ou abacaxi caramelizado.'),
    ('Hambúrgueres Especiais', 'Sanduba Nordestino', 'Pão de batata, hambúrguer smash, carne seca, catupiry, queijo coalho, alface, tomate, bacon, molho de azeitona e cebolas.'),
    ('Hambúrgueres Especiais', 'Quatro Queijos 1 Carne', 'Pão brioche, 1 carne de 200 g e 4 queijos: coalho, cheddar, mussarela e prato.'),
    ('Hambúrgueres Especiais', 'Quatro Queijos Duplo', 'Pão brioche, 2 carnes de 180 g e 4 queijos: coalho, cheddar, mussarela e prato.'),
    ('Hambúrgueres Especiais', 'Combo Minis', '3 mini hambúrgueres, cheddar, bacon, queijo coalho, calabresa, batata palha e batata.'),
    ('Hambúrgueres Especiais', 'Barca do Del', '3 mini hambúrgueres, batata com cheddar, bacon, calabresa e cebola empanada.'),
    ('Hambúrgueres Especiais', 'Salada do Del', 'Carne de hambúrguer, alcatra trinchada, alface, tomate, cenoura, abacaxi, molho especial de cenoura e queijo coalho.'),
    ('Hambúrgueres Especiais', 'Costela Duplo', 'Pão de batata, 2 carnes de costela de 200 g, cheddar, queijo coalho, tomate, molho especial e cebola empanada.'),
    ('Hambúrgueres Especiais', 'Costela Supremo', 'Pão, blend de 150 g, costela desfiada, maionese, molho barbecue, queijo coalho e cebola roxa.'),
    ('Hambúrgueres Especiais', 'Light de Frango', 'Pão de forma integral, hambúrguer de frango, salada, queijo e cream cheese.'),
    ('Hambúrgueres Especiais', 'Light Duplo de Frango', 'Pão de forma integral, 2 hambúrgueres de frango, salada, queijo e cream cheese.'),
    ('Hambúrgueres Especiais', 'Light de Gado', 'Pão de forma integral, cream cheese, salada de alface e cenoura, molho especial, queijo coalho e 1 blend de carne de gado.'),
    ('Hambúrgueres Especiais', 'Light Duplo de Gado', 'Pão de forma integral, cream cheese, 2 blends de carne de gado, salada de alface e cenoura e queijo coalho.'),
    ('Hambúrgueres Caramelizados', 'Hambúrguer Caramelado', 'Pão de hambúrguer, blend especial de 180 g, cebola caramelizada, bacon e mussarela.'),
    ('Hambúrgueres Caramelizados', 'Duplo Caramelado', 'Pão de hambúrguer, 2 blends especiais de 180 g, cebola caramelizada ou abacaxi e molho especial.'),
    ('Combos', 'Combo de Alcatra', E'Pão de batata, salada (alface, tomate e cenoura) e alcatra.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Costela', E'Costela (pão de batata, carne de costela 180 g, cebola empanada, molho especial, tomate, queijo coalho e cheddar) + batata.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Mega', E'Mega (pão, 2 carnes, ovos, bacon, calabresa, molho especial, salada e queijo coalho) + batata.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Picanha', E'Picanha trinchada + carne de hambúrguer + fritas.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Super Cheddar', E'Super Cheddar (pão, carne 200 g, cheddar, bacon e molho especial) + batata.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Texas', E'Texas (pão, 2 carnes, ovo, bacon, molho especial e queijo coalho) + batata.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Tradicional', E'Tradicional (pão, salada, carne de gado ou frango, molho especial e queijo coalho) + batata.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju, Suco de Acerola'),
    ('Combos', 'Combo Família', '6 mini hambúrgueres, anéis de cebola empanados, alcatra com queijo e fritas.'),
    ('Combos', 'Combo Família Buscapé + Refri 1L', '10 mini hambúrgueres, anéis de cebola, fritas com cheddar e refrigerante de 1 litro.'),
    ('Combos Casados (Refri Grátis)', 'Mais Queridos', 'Tradicional (pão, carne, queijo, molho e salada de alface, tomate e cenoura) + Texas (pão, 2 carnes, molho, queijo, ovo e bacon) + guaraná 1 L.'),
    ('Combos Casados (Refri Grátis)', 'Eu e Você', 'Hambúrguer na brasa (pão, carne 190 g, cebola caramelizada, queijo, molho especial e bacon) + Dog do Del (salsicha, molho, milho, ervilha, bacon, calabresa, cheddar e batata palha) + guaraná 1 L.'),
    ('Combos Casados (Refri Grátis)', 'Galera', 'Batata com cheddar e bacon + 5 mini hambúrgueres (pão, carne, molho e queijo) + guaraná 1 L.'),
    ('Combos Casados (Refri Grátis)', 'Trio Ternura', 'Tradicional (pão, carne, molho, ovo e salada de alface, tomate e cenoura) + X Burguer (pão, carne, molho e queijo) + batata + guaraná 1 L.'),
    ('Batatas e Porções', 'Porção de Batata Simples', 'Batata frita, 200 g.'),
    ('Batatas e Porções', 'Porção de Batata com Cheddar e Bacon', 'Batata frita, cheddar e bacon.'),
    ('Batatas e Porções', 'Alcatra com Fritas', 'Batata, alcatra, mussarela e cheiro-verde.'),
    ('Batatas e Porções', 'Batata Nordestina', 'Batata, bacon, cheiro-verde, carne de costela, geleia de pimenta e mussarela.'),
    ('Batatas e Porções', 'Batatão do Del Médio', 'Fritas, cheddar, mussarela, filé, bacon e calabresa.'),
    ('Batatas e Porções', 'Batatão do Del Grande', 'Fritas, mussarela, alcatra, bacon, cheddar e calabresa.'),
    ('Batatas e Porções', 'Porção de Cebola Empanada', 'Cebolas empanadas, 15 unidades.'),
    ('Esfirras', 'Esfirra de Carne', 'Massa aberta com mussarela e carne. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Três Queijos', 'Massa macia com mussarela, cheddar e catupiry. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Costela Desfiada', 'Massa macia com costela desfiada, mussarela, pimentão, geleia de pimenta e cream cheese. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Frango com Catupiry', 'Massa macia com mussarela, frango desfiado e catupiry. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Queijo com Milho', 'Massa aberta com mussarela cremosa e milho verde. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra de Calabresa', 'Massa assada com mussarela, calabresa e azeitona. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Bacon com Cheddar', 'Massa aberta com mussarela, bacon crocante e cheddar. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra de Chocolate', 'Massa macia com mussarela e chocolate. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra de Abacaxi', 'Queijo e abacaxi, finalizada com leite condensado e mel. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra de Camarão', 'Camarão, cream cheese, cheiro-verde, milho e mussarela. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Mista', 'Calabresa, milho e ervilha. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Maria Bonita', 'Mussarela e queijo coalho, finalizada com mel. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Esfirra Lampião', 'Carne de costela, mussarela, queijo coalho, geleia, bacon, cebola e azeitona. (Delivery: mínimo de 3 un.)'),
    ('Esfirras', 'Combo Super Esfirras', '11 esfirras especiais (bacon, Maria Bonita, chocolate, camarão, Lampião e costela) + refrigerante de 1 litro.')
  ) as t(grupo, nome, descricao) loop
    select p.id into strict v_id from pontox.products p join pontox.categories c on c.id = p.category_id where p.name = r.nome and c.name = r.grupo;
    update pontox.products set description = r.descricao, updated_at = now() where id = v_id;
  end loop;
  -- Mini Burguer estava escondido e sem preço
  update pontox.products set price = 6, active = true, available = true where name = 'Mini Burguer';

  /* 3. O que não existia */
  insert into pontox.categories (name, display_order) values
    ('Hot Dogs', 11), ('Refeições', 12), ('Massas', 13), ('Bebidas', 14), ('Paletas e Picolés', 15), ('Sorvetes', 16);
  v_n := 0;
  for r in select * from (values
    ('Hot Dogs', 'Dog Tradicional', 15, 'PORCAO', 'KITCHEN', true, 'Pão, molho, salsicha, milho verde, ervilha, maionese temperada e batata palha.'),
    ('Hot Dogs', 'Dog do Del', 22, 'PORCAO', 'KITCHEN', true, 'Pão, carne, molho, 1 salsicha, milho, ervilha, bacon, calabresa, cheddar, queijo e batata palha.'),
    ('Hot Dogs', 'Dog de Costela Desfiada', 25, 'PORCAO', 'KITCHEN', true, 'Pão de dog, costela desfiada, salsicha, geleia de pimenta, molho especial, molho de queijo, cream cheese, cebola, cheiro-verde e bacon crocante.'),
    ('Hot Dogs', 'Dog Caramelado', 20, 'PORCAO', 'KITCHEN', true, 'Pão de batata, cheddar, bacon, cebola caramelizada, salsicha na brasa, queijo prato e molho especial.'),
    ('Hot Dogs', 'Dogão 30 cm', 30, 'PORCAO', 'KITCHEN', true, 'Pão de 30 cm, carne, molho, 2 salsichas, milho, ervilha, bacon, cenoura, calabresa, cheddar, queijo e batata palha.'),
    ('Refeições', 'Refeição de Picanha', 50, 'PORCAO', 'KITCHEN', true, 'Churrasco de picanha, farofa, arroz, salada e macaxeira. Arroz temperado, branco ou baião: escreva na observação.'),
    ('Refeições', 'Cupim Grill', 50, 'PORCAO', 'KITCHEN', true, 'Refeição completa.'),
    ('Refeições', 'Picanha na Chapa 1 pessoa (200 g)', 75, 'PORCAO', 'KITCHEN', false, 'Picanha, arroz, farofa, salada, cebola empanada e repolho refogado.'),
    ('Refeições', 'Picanha na Chapa 2 pessoas (350 g)', 135, 'PORCAO', 'KITCHEN', true, 'Picanha, arroz, farofa, salada, cebola empanada e repolho refogado.'),
    ('Refeições', 'Picanha na Chapa 3 pessoas (500 g)', 180, 'PORCAO', 'KITCHEN', true, 'Picanha, arroz, farofa, salada, cebola empanada e repolho refogado.'),
    ('Massas', 'Espaguete do Del', 40, 'PORCAO', 'KITCHEN', true, 'Espaguete, mussarela, molho de carne, salsicha, bacon, calabresa, salsinha e parmesão.'),
    ('Bebidas', 'Refrigerante Lata 350 ml', 6, 'BEBIDA', 'BAR', true, 'Sabores: Coca-Cola, Coca-Cola Zero, Guaraná, Guaraná Zero, Jesus, Sprite Zero'),
    ('Bebidas', 'Refrigerante 1 Litro', 12, 'BEBIDA', 'BAR', true, 'Sabores: Guaraná, Guaraná Zero'),
    ('Bebidas', 'Refrigerante 2 Litros', 18, 'BEBIDA', 'BAR', true, 'Sabores: Coca-Cola, Fanta Laranja, Jesus'),
    ('Bebidas', 'Refrigerante Mini', 4, 'BEBIDA', 'BAR', true, 'Sabores: Guaraná'),
    ('Bebidas', 'Refrigerante KS 290 ml (só na mesa)', 4, 'BEBIDA', 'BAR', false, 'Sabores: Coca-Cola, Coca-Cola Zero, Fanta Laranja, Jesus'),
    ('Bebidas', 'Suco no Copo', 8, 'BEBIDA', 'KITCHEN', true, 'Sabores: Abacaxi, Acerola, Caju, Goiaba, Manga'),
    ('Bebidas', 'Suco de Cajá no Copo', 9, 'BEBIDA', 'KITCHEN', true, 'Sabor: Cajá'),
    ('Bebidas', 'Jarra de Suco', 35, 'BEBIDA', 'KITCHEN', true, 'Sabores: Acerola, Caju, Goiaba'),
    ('Bebidas', 'Jarra de Suco de Maracujá', 38, 'BEBIDA', 'KITCHEN', true, null),
    ('Bebidas', 'Água Mineral 500 ml', 4, 'BEBIDA', 'BAR', true, null),
    ('Bebidas', 'Água com Gás 500 ml', 4, 'BEBIDA', 'BAR', true, null),
    ('Bebidas', 'H2OH! Limoneto', 7, 'BEBIDA', 'BAR', true, null),
    ('Bebidas', 'Schweppes', 7, 'BEBIDA', 'BAR', true, null),
    ('Bebidas', 'Energético Monster', 14, 'BEBIDA', 'BAR', false, null),
    ('Paletas e Picolés', 'Paleta Frutos de Goiás', 20, 'SOBREMESA', 'KITCHEN', true, 'Sabores: Açaí com Leite Condensado, Chocolate com Trufas, Coco com Trufas, Maracujá com Leite Condensado, Morango com Leite Condensado, Ninho com Trufas'),
    ('Paletas e Picolés', 'Picolé Especial Frutos de Goiás', 14, 'SOBREMESA', 'KITCHEN', true, 'Sabores: Ninho, Ninho com Morango, Ninho Trufado, Ninho com Abacaxi, Ninho com Flocos de Coco, Ninho com Pistache, Brigadeiro, Chocolate Branco, Skimo, Torta de Maracujá, Ninho Trufado Zero, Ninho com Morango Zero, Belga Proteico, Cookies Proteico, Morango em Pedaços Proteico'),
    ('Paletas e Picolés', 'Picolé Tradicional Frutos de Goiás', 10, 'SOBREMESA', 'KITCHEN', true, 'Sabores: Limão, Melancia, Morango, Pequi, Tapioca'),
    ('Paletas e Picolés', 'Picolé Kids', 7, 'SOBREMESA', 'KITCHEN', false, 'Sabores: Groselha, Uva'),
    ('Sorvetes', 'Sorvete Frutos de Goiás', 95, 'SOBREMESA', 'KITCHEN', true, 'O melhor sorvete do Brasil. Diga o sabor na observação.'),
    ('Sorvetes', 'Pote de Sorvete 1,5 L (só Tapioca)', 72, 'SOBREMESA', 'KITCHEN', true, 'Exclusivo em Lago da Pedra.'),
    ('Sorvetes', 'Pote de Sorvete 1 Litro', 65, 'SOBREMESA', 'KITCHEN', true, 'Diga o sabor na observação.')
  ) as t(grupo, nome, preco, tipo, setor, a_venda, descricao) loop
    select id into strict v_cat from pontox.categories where name = r.grupo;
    v_n := v_n + 1;
    -- Esgotado no Anota entra escondido: é só ativar em Produtos quando voltar
    insert into pontox.products (category_id, name, description, price, active, available, sector, type, tracks_stock, allows_doneness, display_order)
    values (v_cat, r.nome, r.descricao, r.preco, r.a_venda, true, r.setor::pontox.production_sector, r.tipo::pontox.product_type, false, r.nome = 'Refeição de Picanha', 100 + v_n);
  end loop;
end $$;
