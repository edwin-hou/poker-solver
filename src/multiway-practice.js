import {
  createFishRange,
  fishActionForCombo,
  observeFishAction,
  sampleFishCombo,
} from "./fish-model.js";

export const SIX_HANDED_SEATS = Object.freeze([
  Object.freeze({ id: "utg", position: "UTG", order: 0 }),
  Object.freeze({ id: "hj", position: "HJ", order: 1 }),
  Object.freeze({ id: "co", position: "CO", order: 2 }),
  Object.freeze({ id: "btn", position: "BTN", order: 3 }),
  Object.freeze({ id: "sb", position: "SB", order: 4 }),
  Object.freeze({ id: "bb", position: "BB", order: 5 }),
]);

export const HERO_POSITIONS = Object.freeze(SIX_HANDED_SEATS.map((seat) => seat.position));

export const SIX_HANDED_OPPONENTS = Object.freeze(
  SIX_HANDED_SEATS.filter((seat) => seat.position !== "BTN"),
);

const EARLY_POSITIONS = Object.freeze(["utg", "hj", "co"]);

function pick(range, random) {
  if (!range.length) throw new Error("No exact combos fit the curated six-handed practice spot.");
  return sampleFishCombo(range, random);
}

function withoutHiddenCards(range, hiddenCards) {
  const blocked = new Set(hiddenCards);
  return range.filter((combo) => combo.cards.every((card) => !blocked.has(card)));
}

function actionRange(range, context, action) {
  return range.filter((combo) => fishActionForCombo(combo, context) === action);
}

function takesEveryAction(range, contexts, action) {
  return range.filter((combo) => contexts.every((context) =>
    fishActionForCombo(combo, context) === action));
}

export const PRACTICE_FORCED_BETS = Object.freeze({ BTN: 1, SB: 2, BB: 3 });

function baseCommitment(seat, bigBlind) {
  return seat.position === "BB" ? bigBlind : (PRACTICE_FORCED_BETS[seat.position] ?? 0);
}

function unopenedContext(position, openBb = 4) {
  return { type: "sixmax-unopened", position, openBb };
}

function afterLimpContext(position, openBb = 4, limperCount = 1) {
  return { type: "sixmax-after-limp", position, openBb, limperCount };
}

function vsOpenContext(position, openerPosition, openBb, details = {}) {
  return { type: "sixmax-vs-open", position, openerPosition, openBb, ...details };
}

function vsThreeBetContext(position, threeBettorPosition, threeBetBb, details = {}) {
  return { type: "preflop-vs-threebet", position, threeBettorPosition, threeBetBb, ...details };
}

function vsFourBetContext(position, fourBettorPosition, fourBetBb, details = {}) {
  return { type: "preflop-vs-fourbet", position, fourBettorPosition, fourBetBb, ...details };
}

function limpedPlan({ bigBlind, random }) {
  const limperCount = random() < 0.58 ? 2 : 1;
  const choices = limperCount === 1
    ? [[EARLY_POSITIONS[Math.floor(random() * EARLY_POSITIONS.length)]]]
    : [["utg", "hj"], ["utg", "co"], ["hj", "co"]];
  const limperIds = new Set(choices[Math.floor(random() * choices.length)]);
  const firstLimperIndex = Math.min(...[...limperIds].map((id) => EARLY_POSITIONS.indexOf(id)));
  const smallTarget = 15 + Math.max(0, limperCount - 1) * bigBlind;
  const largeTarget = 21 + Math.max(0, limperCount - 1) * bigBlind;
  const responseContextsFor = (id) => {
    const seat = SIX_HANDED_OPPONENTS.find((entry) => entry.id === id);
    return [smallTarget, largeTarget].map((target) => ({
      type: "preflop-vs-open",
      position: seat.position,
      openerPosition: "BTN",
      openBb: target / bigBlind,
      priorAction: limperIds.has(id) ? "limped" : "blind",
      coldCallerCount: limperCount,
    }));
  };
  const plans = new Map();

  for (const id of EARLY_POSITIONS) {
    const seat = SIX_HANDED_OPPONENTS.find((entry) => entry.id === id);
    const index = EARLY_POSITIONS.indexOf(id);
    const context = index <= firstLimperIndex
      ? unopenedContext(seat.position)
      : afterLimpContext(seat.position, 4, limperCount);
    const action = limperIds.has(id) ? "limp" : "fold";
    plans.set(id, {
      action,
      context,
      committed: action === "limp" ? bigBlind : 0,
      status: action === "limp" ? `Limped ${bigBlind}` : "Folded preflop",
      text: action === "limp" ? `limps ${bigBlind}` : "folds",
      provenance: action === "limp"
        ? "Keep the wide, call-first hands this low-stakes loose-passive profile enters without raising."
        : "Remove the obvious premiums and playable hands this low-stakes loose-passive profile would enter.",
    });
  }

  const designatedLimper = [...limperIds][0];
  return {
    kind: "limped",
    plans,
    constraints: new Map([
      [designatedLimper, (range) => takesEveryAction(range, responseContextsFor(designatedLimper), "call")],
      ["bb", (range) => takesEveryAction(range, responseContextsFor("bb"), "call")],
      ["sb", (range) => range.filter((combo) => responseContextsFor("sb").every((context) =>
        fishActionForCombo(combo, context) !== "raise"))],
    ]),
    limperCount,
    callerCount: 0,
    openAmount: 0,
    openerId: null,
    smallTarget,
    largeTarget,
    startingPot: 6 + limperCount * bigBlind,
    spotLabel: `BTN versus ${limperCount} limper${limperCount === 1 ? "" : "s"}`,
  };
}

function raisedPlan({ bigBlind, random }) {
  const openAmount = 12;
  const openBb = openAmount / bigBlind;
  const openerId = random() < 0.55 ? "utg" : "hj";
  const opener = SIX_HANDED_OPPONENTS.find((seat) => seat.id === openerId);
  const laterIds = EARLY_POSITIONS.slice(EARLY_POSITIONS.indexOf(openerId) + 1);
  const callerId = laterIds[Math.floor(random() * laterIds.length)];
  const caller = SIX_HANDED_OPPONENTS.find((seat) => seat.id === callerId);
  const smallTarget = 48;
  const largeTarget = 60;
  const threeBetContextsFor = (position, priorAction) => [smallTarget, largeTarget].map((target) =>
    vsThreeBetContext(position, "BTN", target / bigBlind, {
      priorAction,
      openerPosition: opener.position,
      coldCallerCount: 1,
    }));
  const plans = new Map();

  for (const id of EARLY_POSITIONS) {
    const seat = SIX_HANDED_OPPONENTS.find((entry) => entry.id === id);
    const index = EARLY_POSITIONS.indexOf(id);
    const openerIndex = EARLY_POSITIONS.indexOf(openerId);
    if (index < openerIndex) {
      plans.set(id, {
        action: "fold",
        context: unopenedContext(seat.position, openBb),
        committed: 0,
        status: "Folded preflop",
        text: "folds",
        provenance: "Keep only hands outside this low-stakes loose-passive seat's position-aware entering range.",
      });
      continue;
    }
    if (id === openerId) {
      plans.set(id, {
        action: "raise",
        context: unopenedContext(seat.position, openBb),
        committed: openAmount,
        status: `Raised to ${openAmount}`,
        text: `raises to ${openAmount}`,
        provenance: "Keep the obvious value and broadway hands this low-stakes loose-passive seat raises instead of limping.",
      });
      continue;
    }
    const action = id === callerId ? "call" : "fold";
    const coldCallerCount = EARLY_POSITIONS.indexOf(callerId) < index ? 1 : 0;
    plans.set(id, {
      action,
      context: vsOpenContext(seat.position, opener.position, openBb, {
        priorAction: "none",
        coldCallerCount,
      }),
      committed: action === "call" ? openAmount : 0,
      status: action === "call" ? `Called ${openAmount}` : "Folded preflop",
      text: action === "call" ? `calls ${openAmount}` : "folds",
      provenance: `Apply the ${seat.position} low-stakes loose-passive response using the opener's position, size, and any caller already in the pot.`,
    });
  }

  const constraints = new Map([
    [openerId, (range) => {
      const contexts = threeBetContextsFor(opener.position, "opened");
      return actionRange(range, contexts[0], "call")
        .filter((combo) => fishActionForCombo(combo, contexts[1]) !== "raise");
    }],
    [callerId, (range) => {
      const contexts = threeBetContextsFor(caller.position, "cold-called");
      return actionRange(range, contexts[0], "call")
        .filter((combo) => fishActionForCombo(combo, contexts[1]) !== "raise");
    }],
  ]);
  for (const blindId of ["sb", "bb"]) {
    const blind = SIX_HANDED_OPPONENTS.find((seat) => seat.id === blindId);
    const context = vsOpenContext(blind.position, opener.position, openBb, {
      priorAction: "blind",
      coldCallerCount: 1,
    });
    constraints.set(blindId, (range) => range.filter((combo) =>
      fishActionForCombo(combo, context) !== "raise"));
  }

  return {
    kind: "raised",
    plans,
    constraints,
    limperCount: 0,
    callerCount: 1,
    openAmount,
    openerId,
    smallTarget,
    largeTarget,
    startingPot: 6 + openAmount * 2,
    spotLabel: `BTN facing ${opener.position} raise + 1 caller`,
  };
}

function threeBetPlan({ heroPosition = "BTN", bigBlind, random }) {
  const openAmount = 12;
  const threeBetAmount = 42;
  const openBb = openAmount / bigBlind;
  const threeBetBb = threeBetAmount / bigBlind;
  const openerId = "utg";
  const heroSeat = seatForPosition(heroPosition);
  const threeBettorId = random() < 0.5 || heroSeat.order === 2 ? "hj" : "co";
  const opener = SIX_HANDED_SEATS.find((seat) => seat.id === openerId);
  const threeBettor = SIX_HANDED_SEATS.find((seat) => seat.id === threeBettorId);
  const smallTarget = 105;
  const largeTarget = 126;
  const fourBetContextsFor = (position, priorAction) => [smallTarget, largeTarget].map((target) =>
    vsFourBetContext(position, heroPosition, target / bigBlind, {
      priorAction,
      openerPosition: opener.position,
      threeBettorPosition: threeBettor.position,
    }));
  const plans = new Map();

  for (const seat of SIX_HANDED_SEATS.slice(0, heroSeat.order)) {
    const { id } = seat;
    if (id === openerId) {
      plans.set(id, {
        action: "raise",
        context: unopenedContext(seat.position, openBb),
        committed: openAmount,
        status: `Raised to ${openAmount}`,
        text: `raises to ${openAmount}`,
        provenance: "Keep the obvious value and broadway hands this low-stakes loose-passive seat raises instead of limping.",
      });
      continue;
    }
    if (id === threeBettorId) {
      plans.set(id, {
        action: "raise",
        context: vsOpenContext(seat.position, opener.position, openBb, {
          priorAction: "none",
          coldCallerCount: 0,
        }),
        committed: threeBetAmount,
        status: `3-bet to ${threeBetAmount}`,
        text: `3-bets to ${threeBetAmount}`,
        provenance: `Keep the value-heavy hands this ${seat.position} profile reraises after accounting for the UTG open, position, and lack of dead-money callers.`,
      });
      continue;
    }
    const facingThreeBet = seat.order > threeBettor.order;
    plans.set(id, {
      action: "fold",
      context: facingThreeBet
        ? vsThreeBetContext(seat.position, threeBettor.position, threeBetBb, {
          priorAction: "none",
          openerPosition: opener.position,
        })
        : vsOpenContext(seat.position, opener.position, openBb, {
          priorAction: "none",
          coldCallerCount: 0,
        }),
      committed: baseCommitment(seat, bigBlind),
      status: "Folded preflop",
      text: "folds",
      provenance: facingThreeBet
        ? "Keep hands this seat releases after considering the 3-bet size, positions, and the fact it has not invested voluntarily."
        : `Keep hands below this low-stakes loose-passive ${seat.position} seat's position-aware call and value-reraise ranges.`,
    });
  }

  const openerFacingThreeBet = vsThreeBetContext(opener.position, threeBettor.position, threeBetBb, {
    priorAction: "opened",
    openerPosition: opener.position,
  });
  const constraints = new Map([
    [openerId, (range) => actionRange(range, openerFacingThreeBet, "call")
      .filter((combo) => fourBetContextsFor(opener.position, "opened").every((context) =>
        fishActionForCombo(combo, context) !== "raise"))],
    [threeBettorId, (range) => takesEveryAction(
      range,
      fourBetContextsFor(threeBettor.position, "threebet"),
      "call",
    )],
  ]);
  for (const seat of SIX_HANDED_SEATS.slice(heroSeat.order + 1)) {
    const priorAction = ["sb", "bb"].includes(seat.id) ? "blind" : "none";
    const contexts = [
      vsThreeBetContext(seat.position, threeBettor.position, threeBetBb, {
        priorAction,
        coldCallerCount: 1,
        openerPosition: opener.position,
      }),
      ...fourBetContextsFor(seat.position, priorAction),
    ];
    constraints.set(seat.id, (range) => range.filter((combo) => contexts.every((context) =>
      fishActionForCombo(combo, context) !== "raise")));
  }

  return {
    kind: "threebet",
    plans,
    constraints,
    limperCount: 0,
    callerCount: 0,
    openAmount,
    openerId,
    threeBetAmount,
    threeBettorId,
    smallTarget,
    largeTarget,
    startingPot: 6 + openAmount + threeBetAmount,
    spotLabel: `${heroPosition} facing ${opener.position} open + ${threeBettor.position} 3-bet`,
  };
}

function seatForPosition(position) {
  return SIX_HANDED_SEATS.find((seat) => seat.position === position) ?? null;
}

function unopenedHeroPlan({ heroPosition, bigBlind }) {
  const smallTarget = 10;
  const largeTarget = 15;
  const responseContextsFor = (seat) => [smallTarget, largeTarget].map((target) =>
    vsOpenContext(seat.position, heroPosition, target / bigBlind, {
      priorAction: ["sb", "bb"].includes(seat.id) ? "blind" : "none",
      coldCallerCount: 0,
    }));
  const earlierSeats = SIX_HANDED_SEATS.slice(0, seatForPosition(heroPosition).order);
  const plans = new Map(earlierSeats.map((seat) => [seat.id, foldedPreflopPlan(seat, bigBlind, unopenedContext(seat.position))]));
  const constraints = new Map();
  for (const seat of SIX_HANDED_SEATS.slice(seatForPosition(heroPosition).order + 1)) {
    const contexts = responseContextsFor(seat);
    if (["co", "bb"].includes(seat.id)) {
      constraints.set(seat.id, (range) => takesEveryAction(range, contexts, "call"));
    } else {
      constraints.set(seat.id, (range) => range.filter((combo) => contexts.every((context) =>
        fishActionForCombo(combo, context) !== "raise")));
    }
  }
  return {
    kind: "unopened",
    plans,
    constraints,
    limperCount: 0,
    callerCount: 0,
    openAmount: 0,
    openerId: null,
    smallTarget,
    largeTarget,
    spotLabel: `${heroPosition} first in`,
  };
}

function limpedHeroPlan({ heroPosition, bigBlind, limperCount = 1 }) {
  const earlierSeats = SIX_HANDED_SEATS.slice(0, seatForPosition(heroPosition).order);
  const limperIds = new Set(earlierSeats.slice(0, limperCount).map((seat) => seat.id));
  const smallTarget = 15 + (limperCount - 1) * bigBlind;
  const largeTarget = 21 + (limperCount - 1) * bigBlind;
  const plans = new Map(earlierSeats.map((seat, index) => {
    const context = index === 0
      ? unopenedContext(seat.position)
      : afterLimpContext(seat.position, 4, Math.min(index, limperCount));
    const action = limperIds.has(seat.id) ? {
      action: "limp",
      context,
      committed: bigBlind,
      status: `Limped ${bigBlind}`,
      text: `limps ${bigBlind}`,
      provenance: "Keep hands this player enters for the price of the big blind.",
    } : foldedPreflopPlan(seat, bigBlind, context);
    return [seat.id, action];
  }));
  const responseContextsFor = (seat) => [smallTarget, largeTarget].map((target) =>
    vsOpenContext(seat.position, heroPosition, target / bigBlind, {
      priorAction: limperIds.has(seat.id)
        ? "limped"
        : (["sb", "bb"].includes(seat.id) ? "blind" : "none"),
      coldCallerCount: limperCount,
    }));
  const constraints = new Map();
  for (const seat of SIX_HANDED_SEATS.filter((entry) => entry.position !== heroPosition)) {
    if (plans.get(seat.id)?.action === "fold") continue;
    const contexts = responseContextsFor(seat);
    if (limperIds.has(seat.id) || seat.id === "bb") {
      constraints.set(seat.id, (range) => takesEveryAction(range, contexts, "call"));
    } else {
      constraints.set(seat.id, (range) => range.filter((combo) => contexts.every((context) =>
        fishActionForCombo(combo, context) !== "raise")));
    }
  }
  return {
    kind: "limped",
    plans,
    constraints,
    limperCount,
    callerCount: 0,
    openAmount: 0,
    openerId: null,
    smallTarget,
    largeTarget,
    spotLabel: `${heroPosition} versus ${limperCount} limper${limperCount === 1 ? "" : "s"}`,
  };
}

function raisedHeroPlan({ heroPosition, bigBlind, callerCount = 1, oversizedOpen = false }) {
  const heroSeat = seatForPosition(heroPosition);
  const earlierSeats = SIX_HANDED_SEATS.slice(0, heroSeat.order);
  const opener = callerCount === 0 ? earlierSeats.at(-1)
    : seatForPosition(heroPosition === "BB" && callerCount === 1 ? "BTN" : "UTG");
  const callers = callerCount === 0 ? []
    : earlierSeats.filter((seat) => seat.order > opener.order).slice(-callerCount);
  const callerIds = new Set(callers.map((seat) => seat.id));
  const openAmount = oversizedOpen ? 6 * bigBlind : 12;
  const openBb = openAmount / bigBlind;
  const smallTarget = (3 + callerCount) * openAmount;
  const largeTarget = smallTarget + openAmount;
  const plans = new Map();
  let coldCallerCount = 0;

  for (const seat of SIX_HANDED_SEATS.filter((entry) => entry.order < heroSeat.order)) {
    let action = "fold";
    if (seat.id === opener.id) action = "raise";
    if (callerIds.has(seat.id)) action = "call";
    const context = action === "raise"
      ? unopenedContext(seat.position, openBb)
      : opener.order < seat.order
        ? vsOpenContext(seat.position, opener.position, openBb, {
          priorAction: ["sb", "bb"].includes(seat.id) ? "blind" : "none",
          coldCallerCount,
        })
        : unopenedContext(seat.position);
    plans.set(seat.id, {
      action,
      context,
      committed: action === "raise" || action === "call" ? openAmount : baseCommitment(seat, bigBlind),
      status: action === "raise"
        ? `Raised to ${openAmount}`
        : action === "call"
          ? `Called ${openAmount}`
          : "Folded preflop",
      text: action === "raise"
        ? `raises to ${openAmount}`
        : action === "call"
          ? `calls ${openAmount}`
          : "folds",
      provenance: action === "raise"
        ? "Keep the obvious value, broadway, and mixed attractive hands this position opens instead of limping."
        : action === "call"
          ? "Keep the sticky pairs, broadways, and suited hands this player cold-calls after accounting for the earlier action."
          : "Keep only hands this position releases after considering the action already in front.",
    });
    if (action === "call") coldCallerCount += 1;
  }

  const threeBetContextsFor = (seat, priorAction) => [smallTarget, largeTarget].map((target) =>
    vsThreeBetContext(seat.position, heroPosition, target / bigBlind, {
      priorAction,
      openerPosition: opener.position,
      coldCallerCount: callerCount,
    }));
  const constraints = new Map([
    [opener.id, (range) => {
      const contexts = threeBetContextsFor(opener, "opened");
      return actionRange(range, contexts[0], "call")
        .filter((combo) => fishActionForCombo(combo, contexts[1]) !== "raise");
    }],
    ...callers.map((caller) => [caller.id, (range) => {
      const contexts = threeBetContextsFor(caller, "cold-called");
      return actionRange(range, contexts[0], "call")
        .filter((combo) => fishActionForCombo(combo, contexts[1]) !== "raise");
    }]),
  ]);
  for (const seat of SIX_HANDED_SEATS.filter((entry) => entry.position !== heroPosition)) {
    if (constraints.has(seat.id) || seat.order < heroSeat.order) continue;
    const contexts = threeBetContextsFor(
      seat,
      ["sb", "bb"].includes(seat.id) ? "blind" : "none",
    );
    const openContext = vsOpenContext(seat.position, opener.position, openBb, {
      priorAction: ["sb", "bb"].includes(seat.id) ? "blind" : "none",
      coldCallerCount: callerCount + 1,
    });
    constraints.set(seat.id, (range) => range.filter((combo) =>
      fishActionForCombo(combo, openContext) !== "raise"
      && contexts.every((context) => fishActionForCombo(combo, context) !== "raise")));
  }

  return {
    kind: "raised",
    plans,
    constraints,
    limperCount: 0,
    callerCount,
    openAmount,
    oversizedOpen,
    openerId: opener.id,
    smallTarget,
    largeTarget,
    spotLabel: `${heroPosition} facing ${opener.position} ${oversizedOpen ? "oversized open" : "raise"}${callerCount ? ` + ${callerCount} caller${callerCount === 1 ? "" : "s"}` : ""}`,
  };
}

function foldedPreflopPlan(seat, bigBlind, context) {
  return {
    action: "fold",
    context,
    committed: baseCommitment(seat, bigBlind),
    status: "Folded preflop",
    text: "folds",
    provenance: "Keep hands this seat folds facing the action already in front.",
  };
}

export function practiceScenarioKinds(heroPosition) {
  const order = seatForPosition(heroPosition)?.order;
  if (order === undefined) throw new Error(`Unknown six-handed hero position: ${heroPosition}`);
  return [
    ...(heroPosition !== "BB" ? ["unopened"] : []),
    ...(order > 0 && heroPosition !== "BB" ? ["limped"] : []),
    ...(order > 1 && heroPosition !== "BB" ? ["overlimped"] : []),
    ...(order > 0 ? ["open-only", "large-open"] : []),
    ...(order > 1 ? ["raised", "threebet"] : []),
    ...(order > 2 ? ["multi-caller"] : []),
  ];
}

function planForHeroPosition({ heroPosition, bigBlind, random, scenarioKind }) {
  const roll = random();
  const defaults = { UTG: "unopened", HJ: "limped", CO: "raised", SB: "raised", BB: "raised" };
  const kind = scenarioKind ?? defaults[heroPosition] ?? (roll < 0.35 ? "limped" : roll < 0.78 ? "raised" : "threebet");
  const settings = { heroPosition, bigBlind, random };
  if (kind === "unopened") return unopenedHeroPlan(settings);
  if (kind === "limped" && heroPosition === "BTN") return limpedPlan(settings);
  if (kind === "limped" || kind === "overlimped") {
    return limpedHeroPlan({ ...settings, limperCount: kind === "overlimped" ? 2 : 1 });
  }
  if (kind === "threebet") return threeBetPlan(settings);
  if (kind === "raised" && heroPosition === "BTN") return raisedPlan(settings);
  if (kind === "large-open") return raisedHeroPlan({ ...settings, callerCount: 0, oversizedOpen: true });
  const callerCount = { "open-only": 0, raised: 1, "multi-caller": 2 }[kind];
  return raisedHeroPlan({ ...settings, callerCount });
}

/** Build an interesting six-seat spot with Hero in any position. */
export function createSixHandedPracticeScenario({
  heroCards,
  bigBlind = 3,
  stack = 450,
  random = Math.random,
  scenarioKind,
  heroPosition = "BTN",
} = {}) {
  if (!Array.isArray(heroCards) || heroCards.length !== 2) throw new Error("Six-handed practice needs two hero cards.");
  const normalizedHeroPosition = String(heroPosition).toUpperCase();
  if (!HERO_POSITIONS.includes(normalizedHeroPosition)) {
    throw new Error(`Unknown six-handed hero position: ${heroPosition}`);
  }
  if (scenarioKind !== undefined && !practiceScenarioKinds(normalizedHeroPosition).includes(scenarioKind)) {
    throw new Error(`Invalid six-handed scenario ${scenarioKind} for ${normalizedHeroPosition}.`);
  }
  // Keep the established random stream for callers that choose an explicit drill.
  const plan = planForHeroPosition({ heroPosition: normalizedHeroPosition, bigBlind, random, scenarioKind });
  const hiddenCards = [...heroCards];
  const opponentSeats = SIX_HANDED_SEATS.filter((seat) => seat.position !== normalizedHeroPosition);

  const opponents = opponentSeats.map((seat) => {
    const beliefPrior = createFishRange({ heroCards });
    const dealtPrior = withoutHiddenCards(createFishRange({ heroCards }), hiddenCards);
    const actionPlan = plan.plans.get(seat.id);
    let range = beliefPrior;
    let comboPool = dealtPrior;
    let committed = baseCommitment(seat, bigBlind);
    let status = "Waiting for your action";
    let folded = false;
    const rangeEvents = [{
      street: "preflop",
      text: `${seat.position} starts with every exact combo not blocked by your cards.`,
    }];

    if (actionPlan) {
      range = observeFishAction(range, actionPlan.context, actionPlan.action, heroCards);
      comboPool = actionRange(comboPool, actionPlan.context, actionPlan.action);
      committed = actionPlan.committed;
      status = actionPlan.status;
      folded = actionPlan.action === "fold";
      rangeEvents.push({
        street: "preflop",
        text: `${seat.position} ${actionPlan.text}. ${actionPlan.provenance}`,
      });
    }

    const constraint = plan.constraints.get(seat.id);
    if (constraint) comboPool = constraint(comboPool);
    const combo = pick(comboPool, random);
    hiddenCards.push(...combo.cards);
    return {
      ...seat,
      combo,
      range,
      rangeEvents,
      stack: stack - committed,
      committed,
      status,
      folded,
      preflopAction: actionPlan?.action ?? null,
    };
  });

  const heroSeat = seatForPosition(normalizedHeroPosition);
  const heroCommitted = baseCommitment(heroSeat, bigBlind);
  const startingPot = heroCommitted
    + opponents.reduce((total, opponent) => total + opponent.committed, 0);
  return {
    ...plan,
    opponents,
    heroPosition: normalizedHeroPosition,
    heroId: heroSeat.id,
    heroCommitted,
    heroStack: stack - heroCommitted,
    startingPot,
    preflopActions: opponents
      .filter((opponent) => plan.plans.has(opponent.id))
      .sort((left, right) => left.order - right.order)
      .map((opponent) => ({
        street: "preflop",
        actor: opponent.position,
        text: plan.plans.get(opponent.id).text,
        kind: plan.plans.get(opponent.id).action,
        committed: opponent.committed,
      })),
  };
}
