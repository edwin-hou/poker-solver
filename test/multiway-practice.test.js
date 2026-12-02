import test from "node:test";
import assert from "node:assert/strict";

import {
  HERO_POSITIONS,
  createDeck,
  createFishRange,
  createSixHandedPracticeScenario,
  estimateHeroMultiwayEquity,
  fishActionForCombo,
  parseCards,
  partitionFishRange,
} from "../src/index.js";

import { PRACTICE_FORCED_BETS, practiceScenarioKinds } from "../src/multiway-practice.js";
import { describeTrainerActions, summarizePreflopReraise, trainerPostflopContext } from "../src/trainer-actions.js";

function seededRandom(seed = 1) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
    return value / 0x1_0000_0000;
  };
}

test("six-handed practice deals five distinct opponents and preserves real blind commitments", () => {
  const heroCards = parseCards("As Kd", { exact: 2 });
  const scenario = createSixHandedPracticeScenario({
    heroCards,
    scenarioKind: "limped",
    random: seededRandom(42),
  });
  const dealt = [...heroCards, ...scenario.opponents.flatMap((opponent) => opponent.combo.cards)];
  const early = scenario.opponents.filter((opponent) => ["utg", "hj", "co"].includes(opponent.id));

  assert.deepEqual(scenario.opponents.map((opponent) => opponent.position), ["UTG", "HJ", "CO", "SB", "BB"]);
  assert.equal(new Set(dealt).size, dealt.length);
  assert.ok([1, 2].includes(early.filter((opponent) => !opponent.folded).length));
  assert.ok(early.some((opponent) => opponent.folded));
  assert.equal(scenario.heroCommitted, 1);
  assert.equal(scenario.heroStack, 449);
  assert.equal(scenario.opponents.find((opponent) => opponent.id === "sb").committed, 2);
  assert.equal(scenario.opponents.find((opponent) => opponent.id === "bb").committed, 3);
  assert.ok(scenario.opponents.every((opponent) => opponent.stack + opponent.committed === 450));
  assert.equal(scenario.startingPot, 6 + scenario.limperCount * 3);
  assert.ok(scenario.opponents.every((opponent) => opponent.range.every((combo) => !("probability" in combo))));
});

test("practice generates a real six-handed table with Hero in every position", () => {
  const heroCards = parseCards("As Kd", { exact: 2 });
  const expectedKinds = {
    UTG: "unopened",
    HJ: "limped",
    CO: "raised",
    SB: "raised",
    BB: "raised",
  };

  for (const [index, heroPosition] of HERO_POSITIONS.entries()) {
    const scenario = createSixHandedPracticeScenario({
      heroCards,
      heroPosition,
      random: seededRandom(100 + index),
    });
    const dealt = [...heroCards, ...scenario.opponents.flatMap((opponent) => opponent.combo.cards)];
    const tablePositions = [heroPosition, ...scenario.opponents.map((opponent) => opponent.position)];

    assert.equal(scenario.heroPosition, heroPosition);
    assert.equal(scenario.opponents.length, 5);
    assert.deepEqual([...tablePositions].sort(), [...HERO_POSITIONS].sort());
    assert.equal(new Set(dealt).size, dealt.length);
    assert.equal(
      scenario.startingPot,
      scenario.heroCommitted + scenario.opponents.reduce((sum, opponent) => sum + opponent.committed, 0),
    );
    assert.equal(scenario.heroStack + scenario.heroCommitted, 450);
    assert.ok(scenario.opponents.every((opponent) => opponent.stack + opponent.committed === 450));
    if (expectedKinds[heroPosition]) assert.equal(scenario.kind, expectedKinds[heroPosition]);
  }
});

test("both isolation sizings create a genuinely multiway flop without curated premium 3-bets", () => {
  const heroCards = parseCards("Qs Jd", { exact: 2 });
  const scenario = createSixHandedPracticeScenario({
    heroCards,
    scenarioKind: "limped",
    random: seededRandom(9),
  });

  for (const target of [scenario.smallTarget, scenario.largeTarget]) {
    const actions = scenario.opponents
      .filter((opponent) => !opponent.folded)
      .map((opponent) => fishActionForCombo(opponent.combo, {
        type: "preflop-vs-open",
        openBb: target / 3,
      }));
    assert.ok(actions.filter((action) => action === "call").length >= 2);
    assert.ok(!actions.includes("raise"));
  }

  const bigBlindRange = scenario.opponents.find((opponent) => opponent.id === "bb").range;
  const smallResponses = partitionFishRange(
    bigBlindRange,
    { type: "preflop-vs-open", openBb: scenario.smallTarget / 3 },
    heroCards,
  );
  const largeResponses = partitionFishRange(
    bigBlindRange,
    { type: "preflop-vs-open", openBb: scenario.largeTarget / 3 },
    heroCards,
  );
  assert.ok(smallResponses.call.length > largeResponses.call.length);
  assert.ok((smallResponses.fold?.length ?? 0) < (largeResponses.fold?.length ?? 0));
});

test("raised-pot practice includes an early open, cold call, and position-aware squeeze responses", () => {
  const heroCards = parseCards("Qs Jd", { exact: 2 });
  const scenario = createSixHandedPracticeScenario({
    heroCards,
    scenarioKind: "raised",
    random: seededRandom(12),
  });
  const early = scenario.opponents.filter((opponent) => ["utg", "hj", "co"].includes(opponent.id));
  const opener = scenario.opponents.find((opponent) => opponent.id === scenario.openerId);
  const caller = early.find((opponent) => opponent.preflopAction === "call");

  assert.equal(scenario.kind, "raised");
  assert.equal(early.filter((opponent) => opponent.preflopAction === "raise").length, 1);
  assert.equal(early.filter((opponent) => opponent.preflopAction === "call").length, 1);
  assert.ok(early.some((opponent) => opponent.preflopAction === "fold"));
  assert.equal(scenario.startingPot, 30);
  assert.ok(opener);
  assert.ok(caller);

  for (const opponent of [opener, caller]) {
    const priorAction = opponent.id === scenario.openerId ? "opened" : "cold-called";
    const context = (target) => ({
      type: "preflop-vs-threebet",
      position: opponent.position,
      threeBettorPosition: "BTN",
      threeBetBb: target / 3,
      priorAction,
      openerPosition: opener.position,
      coldCallerCount: 1,
    });
    assert.equal(fishActionForCombo(opponent.combo, context(scenario.smallTarget)), "call");
    assert.notEqual(fishActionForCombo(opponent.combo, context(scenario.largeTarget)), "raise");
  }

  const smallResponses = partitionFishRange(opener.range, {
    type: "preflop-vs-threebet",
    position: opener.position,
    threeBettorPosition: "BTN",
    threeBetBb: scenario.smallTarget / 3,
    priorAction: "opened",
    openerPosition: opener.position,
    coldCallerCount: 1,
  }, heroCards);
  const largeResponses = partitionFishRange(opener.range, {
    type: "preflop-vs-threebet",
    position: opener.position,
    threeBettorPosition: "BTN",
    threeBetBb: scenario.largeTarget / 3,
    priorAction: "opened",
    openerPosition: opener.position,
    coldCallerCount: 1,
  }, heroCards);
  assert.ok(smallResponses.call.length > largeResponses.call.length);
  assert.ok((smallResponses.fold?.length ?? 0) < (largeResponses.fold?.length ?? 0));
});

test("3-bet practice realizes an early re-raise and responds by prior role to BTN 4-bets", () => {
  const heroCards = parseCards("7s 6s", { exact: 2 });
  const scenario = createSixHandedPracticeScenario({
    heroCards,
    scenarioKind: "threebet",
    random: seededRandom(23),
  });
  const opener = scenario.opponents.find((opponent) => opponent.id === scenario.openerId);
  const threeBettor = scenario.opponents.find((opponent) => opponent.id === scenario.threeBettorId);
  const early = scenario.opponents.filter((opponent) => ["utg", "hj", "co"].includes(opponent.id));

  assert.equal(scenario.kind, "threebet");
  assert.equal(early.filter((opponent) => opponent.preflopAction === "raise").length, 2);
  assert.ok(early.some((opponent) => opponent.preflopAction === "fold"));
  assert.equal(scenario.startingPot, 60);
  assert.ok(opener);
  assert.ok(threeBettor);
  assert.equal(fishActionForCombo(opener.combo, {
    type: "preflop-vs-threebet",
    position: opener.position,
    threeBettorPosition: threeBettor.position,
    threeBetBb: scenario.threeBetAmount / 3,
    priorAction: "opened",
    openerPosition: opener.position,
  }), "call");

  for (const target of [scenario.smallTarget, scenario.largeTarget]) {
    assert.equal(fishActionForCombo(threeBettor.combo, {
      type: "preflop-vs-fourbet",
      position: threeBettor.position,
      fourBettorPosition: "BTN",
      fourBetBb: target / 3,
      priorAction: "threebet",
      openerPosition: opener.position,
      threeBettorPosition: threeBettor.position,
    }), "call");
    assert.notEqual(fishActionForCombo(opener.combo, {
      type: "preflop-vs-fourbet",
      position: opener.position,
      fourBettorPosition: "BTN",
      fourBetBb: target / 3,
      priorAction: "opened",
      openerPosition: opener.position,
      threeBettorPosition: threeBettor.position,
    }), "raise");
  }
});

test("early-seat model exposes every legal fold, limp, raise, call, and re-raise bucket", () => {
  const heroCards = parseCards("As Kd", { exact: 2 });
  const range = createFishRange({ heroCards });
  const contexts = [
    {
      context: { type: "sixmax-unopened", position: "UTG", openBb: 4 },
      actions: ["fold", "limp", "raise"],
    },
    {
      context: { type: "sixmax-after-limp", position: "HJ", openBb: 4 },
      actions: ["fold", "limp", "raise"],
    },
    {
      context: {
        type: "sixmax-vs-open",
        position: "CO",
        openerPosition: "UTG",
        openBb: 4,
        coldCallerCount: 1,
      },
      actions: ["fold", "call", "raise"],
    },
    {
      context: {
        type: "preflop-vs-threebet",
        position: "UTG",
        threeBettorPosition: "BTN",
        threeBetBb: 16,
        priorAction: "opened",
      },
      actions: ["fold", "call", "raise"],
    },
    {
      context: {
        type: "preflop-vs-fourbet",
        position: "CO",
        fourBettorPosition: "BTN",
        fourBetBb: 35,
        priorAction: "threebet",
      },
      actions: ["fold", "call", "raise"],
    },
  ];

  for (const { context, actions } of contexts) {
    const partitions = partitionFishRange(range, context, heroCards);
    assert.equal(actions.reduce((sum, action) => sum + partitions[action].length, 0), range.length);
    assert.ok(actions.every((action) => partitions[action].length > 0));
  }
});

test("multiway equity samples compatible exact combos from every active marginal range", () => {
  const heroCards = parseCards("As Kd", { exact: 2 });
  const board = parseCards("Qs Ts 7h", { exact: 3 });
  const scenario = createSixHandedPracticeScenario({
    heroCards,
    scenarioKind: "raised",
    random: seededRandom(17),
  });
  const ranges = scenario.opponents.filter((opponent) => !opponent.folded).map((opponent) => opponent.range);
  const equity = estimateHeroMultiwayEquity(heroCards, board, ranges, {
    samples: 100,
    random: seededRandom(31),
  });

  assert.ok(Number.isFinite(equity));
  assert.ok(equity >= 0 && equity <= 1);
  assert.ok(ranges.length >= 3, "the pre-isolation table should include limpers plus both blinds");
});

test("multiway players check through to the in-position practice decision", () => {
  const heroCards = parseCards("2c 3d", { exact: 2 });
  const scenario = createSixHandedPracticeScenario({
    heroCards,
    scenarioKind: "limped",
    random: seededRandom(5),
  });
  const board = createDeck([
    ...heroCards,
    ...scenario.opponents.flatMap((opponent) => opponent.combo.cards),
  ]).slice(0, 3);
  const context = { type: "postflop-multiway-first", board };

  assert.ok(scenario.opponents.every((opponent) => fishActionForCombo(opponent.combo, context) === "check"));
});

test("expanded drills deal legal first-in, limp, open, squeeze, and cold 4-bet spots", () => {
  const heroCards = parseCards("As Kd", { exact: 2 });
  const callerCounts = { "open-only": 0, raised: 1, "multi-caller": 2 };
  for (const heroPosition of HERO_POSITIONS) {
    for (const scenarioKind of practiceScenarioKinds(heroPosition)) {
      const scenario = createSixHandedPracticeScenario({
        heroCards, heroPosition, scenarioKind, random: seededRandom(57),
      });
      const positions = scenario.preflopActions.map(({ actor }) => actor);
      assert.deepEqual(positions, HERO_POSITIONS.slice(0, HERO_POSITIONS.indexOf(heroPosition)));
      assert.ok(scenario.preflopActions.every(({ kind, committed }) => kind && committed >= 0));
      if (scenarioKind in callerCounts) assert.equal(scenario.callerCount, callerCounts[scenarioKind]);
      if (scenarioKind === "overlimped") assert.equal(scenario.limperCount, 2);
      if (scenarioKind === "threebet") {
        assert.equal(scenario.preflopActions.filter(({ kind }) => kind === "raise").length, 2);
      }
    }
  }
  assert.throws(() => createSixHandedPracticeScenario({ heroCards, heroPosition: "UTG", scenarioKind: "threebet" }),
    /Invalid six-handed scenario/);
});

test("recorded decisions keep the preflop price and track a new raise after a flop call", () => {
  const actions = [
    { street: "preflop", actor: "UTG", kind: "raise", committed: 12 },
    { street: "preflop", actor: "HJ", kind: "call", committed: 12 },
    { street: "preflop", actor: "Hero", kind: "raise", committed: 42 },
    { street: "preflop", actor: "BB", kind: "call", committed: 42 },
    { street: "flop", actor: "Board", text: "Flop cards" },
    { street: "flop", actor: "BB", kind: "check", committed: 0 },
    { street: "flop", actor: "Hero", kind: "bet", committed: 30 },
    { street: "flop", actor: "HJ", kind: "call", committed: 30 },
    { street: "flop", actor: "BB", kind: "raise", committed: 100 },
    { street: "flop", actor: "HJ", kind: "fold", committed: 30 },
  ];
  const result = describeTrainerActions(actions, { heroPosition: "BTN", forcedBets: PRACTICE_FORCED_BETS });
  assert.equal(result[1].facing, "UTG open to $12 · $12 to call");
  assert.equal(result[2].paid, 41);
  assert.equal(result[3].facing, "Your 3-bet to $42 · $39 to call");
  assert.equal(result[3].paid, 39);
  assert.equal(result[5].facing, "No bet to call");
  assert.equal(result[9].facing, "BB raise to $100 · $70 to call");
  assert.equal(result[9].paid, 0);
  assert.ok(actions.every((entry) => entry.facing === undefined));
});

test("postflop context uses the last shown raiser and Hero's actual checkback", () => {
  const opponent = { id: "bb", position: "BB", stack: 390, profile: "aggressive", postflopLine: [] };
  const source = {
    heroPosition: "BTN", heroStack: 390, opponents: [opponent], pot: 63,
    street: "flop", board: parseCards("Ks 7s 2d", { exact: 3 }),
    actions: [
      { street: "preflop", actor: "BB", kind: "raise" },
      { street: "preflop", actor: "Hero", kind: "raise" },
    ],
  };
  const flop = trainerPostflopContext(source, opponent, "postflop-first");
  assert.equal(flop.preflopRaiseCount, 2);
  assert.equal(flop.wasPreflopAggressor, false);
  assert.equal(flop.donk, true);

  source.street = "river";
  source.board = parseCards("Ks 7s 2d 9c 3h", { exact: 5 });
  source.actions.push({ street: "turn", actor: "BB", kind: "check" }, { street: "turn", actor: "Hero", kind: "check" });
  const river = trainerPostflopContext(source, opponent, "postflop-first");
  assert.equal(river.heroCheckedBackPreviousStreet, true);
  assert.equal(river.donk, false);
  assert.equal(river.profile, "aggressive");
});

test("oversized openings deal and display a narrower public range", () => {
  const heroCards = parseCards("4s 6d", { exact: 2 });
  const options = { heroCards, heroPosition: "BB", random: seededRandom(11) };
  const normal = createSixHandedPracticeScenario({ ...options, scenarioKind: "open-only" });
  const large = createSixHandedPracticeScenario({ ...options, scenarioKind: "large-open" });
  const openingRange = (spot) => spot.opponents.find(({ id }) => id === spot.openerId).range;
  assert.equal(large.openAmount, 18);
  assert.equal(large.callerCount, 0);
  assert.match(large.spotLabel, /oversized open/);
  assert.ok(openingRange(large).length < openingRange(normal).length);
  assert.ok(openingRange(large).every(({ classLabel }) => ["AA", "KK", "QQ", "JJ", "AKs", "AKo", "AQs"].includes(classLabel)));
});

test("the board recap names callers of the final preflop reraise", () => {
  const squeeze = [
    { street: "preflop", actor: "UTG", kind: "raise", committed: 12 },
    { street: "preflop", actor: "HJ", kind: "call", committed: 12 },
    { street: "preflop", actor: "Hero", kind: "raise", committed: 48 },
    { street: "preflop", actor: "UTG", kind: "call", committed: 48 },
  ];
  assert.equal(summarizePreflopReraise(squeeze.slice(0, 2)), "");
  assert.equal(summarizePreflopReraise(squeeze.slice(0, 3)), "");
  assert.equal(summarizePreflopReraise(squeeze), "UTG called your $48 3-bet");
  assert.equal(summarizePreflopReraise([
    ...squeeze,
    { street: "preflop", actor: "HJ", kind: "call", committed: 48 },
    { street: "flop", actor: "BB", kind: "call", committed: 30 },
  ]), "UTG and HJ called your $48 3-bet");
  assert.equal(summarizePreflopReraise([
    ...squeeze.slice(0, 3),
    { street: "preflop", actor: "UTG", kind: "raise", committed: 110 },
    { street: "preflop", actor: "Hero", kind: "call", committed: 110 },
  ]), "You called UTG’s $110 4-bet");
});
