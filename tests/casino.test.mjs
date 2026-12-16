import assert from "node:assert/strict";
import test from "node:test";
import { filterHiddenBrands, filterHiddenProviders, gameImage, isProviderHidden, mapSysGames, pickSportsGame, toCents, toLobbyCatalog, toUnits } from "../lib/casino.mjs";

test("toCents converte unidades da moeda em centavos", () => {
  assert.equal(toCents(10), 1000);
  assert.equal(toCents(25.5), 2550);
  assert.equal(toCents(0.25), 25);
  assert.equal(toCents("1.99"), 199);
  assert.equal(toCents(0), 0);
});

test("toCents recusa valores inválidos", () => {
  assert.ok(Number.isNaN(toCents("abc")));
  assert.ok(Number.isNaN(toCents(undefined)));
});

test("toUnits converte centavos em unidades", () => {
  assert.equal(toUnits(2550), 25.5);
  assert.equal(toUnits(0), 0);
  assert.equal(toUnits(null), 0);
});

test("mapSysGames converte o catálogo da Syssoft para o formato do clone", () => {
  const [g] = mapSysGames([
    {
      id: 109520,
      name: "Roulette by Luna",
      cdn_image: "https://img/roulette.png",
      provider: { name: "Vibra GS", slug: "vibra-gs" },
      categories: [{ name: "Casino", slug: "casino" }, { name: "Nuevos", slug: "nuevos" }],
      tags: [],
    },
  ]);
  assert.equal(g.id, "109520");
  assert.equal(g.name, "Roulette by Luna");
  assert.equal(g.slug, "roulette-by-luna");
  // imagens externas passam pelo proxy do nosso domínio
  assert.equal(g.image, "/api/media?u=" + encodeURIComponent("https://img/roulette.png"));
  assert.equal(g.provider, "Vibra GS");
  assert.deepEqual(g.categories, ["casino", "nuevos"]);
  assert.equal(g.mainCategory, "casino");
});

test("mapSysGames gera slugs únicos quando os nomes repetem", () => {
  const games = mapSysGames([
    { id: 1, name: "Fortune Rabbit", provider: { name: "A" } },
    { id: 2, name: "Fortune Rabbit", provider: { name: "B" } },
  ]);
  assert.equal(games[0].slug, "fortune-rabbit");
  assert.equal(games[1].slug, "fortune-rabbit-2");
});

test("esconde provedores desabilitados do catálogo", () => {
  assert.equal(isProviderHidden("Vibra GS"), true);
  assert.equal(isProviderHidden("Hacksaw Gaming"), true);
  assert.equal(isProviderHidden("Pragmatic Play"), false);
  const out = filterHiddenProviders([
    { provider: "Vibra GS" },
    { provider: "Hacksaw Gaming" },
    { provider: "Habanero" },
  ]);
  assert.deepEqual(out.map((g) => g.provider), ["Habanero"]);
});

test("esconde os jogos da marca TADA (AWC ainda não ativada)", () => {
  const raw = [
    { id: 1, name: "Jogo TADA", brand: { name: "TADA", brand_id: "tada" } },
    { id: 2, name: "Sexy Baccarat", brand: { name: "Sexy Baccarat", brand_id: "sexy-baccarat" } },
    { id: 3, name: "Sem marca", brand: null },
  ];
  assert.deepEqual(filterHiddenBrands(raw).map((g) => g.id), [2, 3]);
});

test("pickSportsGame escolhe o jogo do sportsbook e ignora jogo de cassino com categoria sports", () => {
  const boxing = { id: "109245", name: "Boxing King", categories: ["sports"] };
  const sportsbook = { id: "200001", name: "Esportes", categories: ["sportsbook"] };
  assert.equal(pickSportsGame([boxing]), null);
  assert.equal(pickSportsGame([boxing, sportsbook]).id, "200001");
  assert.equal(pickSportsGame([{ id: "3", name: "Sportsbook" }]).id, "3");
  assert.equal(pickSportsGame(null), null);
});

test("gameImage não quebra URLs já locais e cobre CDNs mortos", () => {
  assert.equal(gameImage("/api/media?u=abc"), "/api/media?u=abc");
  assert.equal(gameImage(""), "/assets/brand/logo.png");
  assert.equal(gameImage("https://lh3.googleusercontent.com/x.png"), "/assets/brand/logo.png");
  assert.equal(gameImage("https://drive.google.com/x.png"), "/api/media?u=" + encodeURIComponent("https://drive.google.com/x.png"));
});

test("mapSysGames usa o logo da marca quando o jogo não tem imagem", () => {
  const [g] = mapSysGames([{ id: 9, name: "Sem arte", provider: { name: "X" } }]);
  assert.equal(g.image, "/assets/brand/logo.png");
});

test("toLobbyCatalog monta jogos, categorias e provedores do lobby", () => {
  const lobby = toLobbyCatalog([
    { id: "1", slug: "a", name: "A", image: "https://x/a.png", provider: "P", categories: ["slots"] },
    { id: "2", slug: "b", name: "B", image: "", provider: "P", categories: ["crash"] },
  ]);
  assert.equal(Object.keys(lobby.games).length, 2);
  assert.equal(lobby.categories.slots.totalGames, 1);
  assert.equal(lobby.categories.crash.totalGames, 1);
  assert.equal(lobby.categories.cassino.totalGames, 2);
  assert.equal(lobby.providers.P.gamesAmount, 2);
  assert.deepEqual(lobby.games.a, { ...lobby.games.a, id: "1", name: "A", image: "/api/media?u=" + encodeURIComponent("https://x/a.png") });
});

test("mapSysGames aceita nomes sem letras e usa o id", () => {
  const [g] = mapSysGames([{ id: 777, name: "🎰", provider: null }]);
  assert.equal(g.slug, "jogo-777");
  assert.equal(g.provider, "");
  assert.deepEqual(g.categories, []);
});
