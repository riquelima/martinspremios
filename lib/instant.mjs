// Jogo do Bicho Instantâneo: sorteio imediato e liquidação pela tabela do bicho.

export const ANIMALS = [
  "Avestruz", "Águia", "Burro", "Borboleta", "Cachorro",
  "Cabra", "Carneiro", "Camelo", "Cobra", "Coelho",
  "Cavalo", "Elefante", "Galo", "Gato", "Jacaré",
  "Leão", "Macaco", "Porco", "Pavão", "Peru",
  "Touro", "Tigre", "Urso", "Veado", "Vaca",
];

// Grupo (1-25) da dezena final do prêmio, na regra clássica do bicho.
// 01-04 → 1 (Avestruz) ... 97-00 → 25 (Vaca).
export function groupOfDezena(dezena) {
  const d = ((Number(dezena) % 100) + 100) % 100;
  return Math.floor(((d - 1 + 100) % 100) / 4) + 1;
}

export function animalOfGroup(group) {
  const g = Number(group);
  return g >= 1 && g <= 25 ? ANIMALS[g - 1] : null;
}

// Sorteia "count" prêmios (número de 4 dígitos + grupo de 2 dígitos).
export function makeDraw(rand = Math.random, count = 5) {
  return Array.from({ length: count }, () => {
    const number = String(Math.floor(rand() * 10000)).padStart(4, "0");
    const group = groupOfDezena(Number(number.slice(-2)));
    return { number, group: String(group).padStart(2, "0") };
  });
}

// Índice do prêmio (1..N) em que o grupo escolhido apareceu, ou null.
export function groupPosition(draw, group) {
  const wanted = String(Number(group)).padStart(2, "0");
  const i = (draw || []).findIndex((p) => String(p.group).padStart(2, "0") === wanted);
  return i < 0 ? null : i + 1;
}
