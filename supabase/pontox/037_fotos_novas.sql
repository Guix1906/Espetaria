-- Fotos que faltavam no cardapio do Sanduba (29/12/2026, aplicada). So pontox; pode rodar de novo.
-- Antes: Galera e Super Esfirras usavam foto pequena (combo-galera.webp e combo-super-esfirras.webp); os outros dois, nenhuma.
UPDATE pontox.products p SET image_url = v.url
FROM (VALUES
  ('Galera', '/menu-sanduba/galera-5-minis.webp'),
  ('Combo Super Esfirras', '/menu-sanduba/super-esfirras-11.webp'),
  ('Picanha na Chapa 1 pessoa (200 g)', '/menu-sanduba/picanha-chapa-1.webp'),
  ('Picolé Kids', '/menu-sanduba/picole-kids.webp')
) v(nome, url)
WHERE p.name = v.nome;