/** Describe each recorded decision using the public betting action. */
export function describeTrainerActions(actions, { heroPosition, forcedBets }) {
  let street;
  let committed;
  let limpers;
  let price;
  let aggressor;
  let raises;

  return actions.map((entry) => {
    if (entry.street !== street) {
      street = entry.street;
      const preflop = street === "preflop";
      committed = new Map(preflop ? Object.entries(forcedBets) : []);
      price = preflop ? forcedBets.BB : 0;
      aggressor = null;
      raises = 0;
      limpers = [];
    }
    if (!entry.kind) return entry;

    const seat = entry.actor === "Hero" ? heroPosition : entry.actor;
    const prior = committed.get(seat) ?? 0;
    const toCall = Math.max(0, price - prior);
    let facing = "Unopened action";
    if (toCall > 0 && aggressor) {
      const action = street === "preflop"
        ? (raises === 1 ? "open" : `${raises + 1}-bet`)
        : aggressor.kind;
      facing = `${aggressor.actor} ${action} to $${price} · $${toCall} to call`;
    } else if (street === "preflop" && limpers.length) {
      facing = `${limpers.join(", ")} ${limpers.length === 1 ? "limp" : "limps"} · $${toCall} to call`;
    } else if (street === "preflop" && toCall > 0) {
      facing = `Big blind $${price} · $${toCall} to call`;
    } else if (street !== "preflop") {
      facing = "No bet to call";
    }

    const paid = entry.committed - prior;
    committed.set(seat, entry.committed);
    if (entry.kind === "limp") limpers.push(seat);
    if (entry.committed > price && ["raise", "bet"].includes(entry.kind)) {
      aggressor = {
        actor: entry.actor === "Hero" ? "Your" : entry.actor,
        kind: price === 0 ? "bet" : "raise",
      };
      price = entry.committed;
      raises += 1;
    }
    return { ...entry, facing, paid };
  });
}

/** Describe who matched the last preflop reraise on this branch. */
export function summarizePreflopReraise(actions) {
  const preflop = actions.filter((entry) => entry.street === "preflop");
  const raises = preflop.filter((entry) => entry.kind === "raise");
  if (raises.length < 2) return "";

  const reraise = raises.at(-1);
  const callers = preflop.slice(preflop.indexOf(reraise) + 1)
    .filter((entry) => entry.kind === "call")
    .map((entry) => entry.actor === "Hero" ? "You" : entry.actor);
  if (!callers.length) return "";

  const names = callers.length === 1 ? callers[0]
    : `${callers.slice(0, -1).join(", ")} and ${callers.at(-1)}`;
  const raiser = reraise.actor === "Hero" ? "your" : `${reraise.actor}’s`;
  return `${names} called ${raiser} $${reraise.committed} ${raises.length + 1}-bet`;
}

const POSTFLOP_ORDER = ["SB", "BB", "UTG", "HJ", "CO", "BTN"];

/** Reuse the public hand state for play, range previews, and coaching. */
export function trainerPostflopContext(source, opponent, type, extra = {}) {
  const live = source.opponents.filter((seat) => !seat.folded);
  const actions = source.actions;
  const line = opponent.postflopLine ?? [];
  const prior = line.findLast((entry) => entry.street !== source.street);
  const earlierAggression = new Set(line.filter((entry) =>
    entry.street !== source.street && (entry.action === "bet" || entry.action === "raise"),
  ).map((entry) => entry.street));
  const preflopRaises = actions.filter((entry) => entry.street === "preflop" && entry.kind === "raise");
  const previousStreet = ["preflop", "flop", "turn"][["flop", "turn", "river"].indexOf(source.street)];
  const previousAction = actions.findLast((entry) => entry.street === previousStreet && entry.kind);
  const lastAggressor = source.street === "flop" ? preflopRaises.at(-1)?.actor
    : actions.findLast((entry) => entry.street === previousStreet && ["bet", "raise"].includes(entry.kind))?.actor;
  const positionOrder = POSTFLOP_ORDER.indexOf(opponent.position);
  const inPosition = [source.heroPosition, ...live.map((seat) => seat.position)]
    .every((position) => POSTFLOP_ORDER.indexOf(position) <= positionOrder);
  const aggressorBehind = [source.heroPosition, ...live.map((seat) => seat.position)]
    .some((position) => POSTFLOP_ORDER.indexOf(position) > positionOrder
      && (lastAggressor === position || (lastAggressor === "Hero" && position === source.heroPosition)));
  return {
    type,
    board: source.board,
    profile: opponent.profile,
    opponentCount: live.length,
    headsUp: live.length === 1,
    inPosition,
    donk: aggressorBehind,
    preflopRaiseCount: preflopRaises.length,
    wasPreflopAggressor: preflopRaises.at(-1)?.actor === opponent.position,
    previousFishAction: prior?.action ?? null,
    barrelCount: earlierAggression.size,
    spr: Math.min(opponent.stack, source.heroStack) / Math.max(1, source.pot),
    passiveRiverStab: source.street === "river" && earlierAggression.size === 0,
    heroCheckedBackPreviousStreet: previousAction?.actor === "Hero" && previousAction.kind === "check",
    ...extra,
  };
}
