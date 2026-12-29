/** Busca do cardápio do Sanduba: não liga para acento, hífen, plural nem para o jeito de escrever mais comum. */

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Como o cliente escreve → como está no cadastro (já sem acento). */
const SAME: [RegExp, string][] = [
  [/\bcachorros? quentes?\b/g, 'dog'],
  [/\bhot ?dogs?\b/g, 'dog'],
  [/\b(?:hamburger|hamburgers|burger|burgers|burguers?|humburguer|hamburgue)\b/g, 'burguer'],
  [/\b(?:esfihas?|esfiras?|sfihas?)\b/g, 'esfirra'],
  [/\b(?:mucarela|mozarela|mozzarella|mussarella|muzarela)\b/g, 'mussarela'],
  [/\bcatupiri\b/g, 'catupiry'],
  [/\bcalabreza\b/g, 'calabresa'],
  [/\bchedar\b/g, 'cheddar'],
  [/\b(?:macarronada|macarrao|spaghetti|espagueti)\b/g, 'espaguete'],
  [/\bcoca cola\b/g, 'coca'],
];
const SMALL = new Set(['a', 'o', 'e', 'de', 'do', 'da', 'com', 'sem', 'no', 'na']);

/** Palavras procuradas, já no jeito do cadastro. */
export function searchWords(query: string): string[] {
  let text = plain(query);
  for (const [from, to] of SAME) text = text.replace(from, to);
  const words = text.split(' ').filter(Boolean);
  const strong = words.filter((w) => !SMALL.has(w));
  return (strong.length ? strong : words).map((w) => (w.length > 4 ? w.replace(/s$/, '') : w));
}

/** O item tem todas as palavras no nome, na descrição ou na categoria? Uma letra só ("x burguer") vale como palavra inteira. */
export function matchesSearch(item: { name: string; description?: string | null; category?: string }, words: string[]): boolean {
  if (!words.length) return true;
  const text = ` ${plain(`${item.name} ${item.description ?? ''} ${item.category ?? ''}`)} `;
  return words.every((w) => text.includes(w.length === 1 ? ` ${w} ` : w));
}
