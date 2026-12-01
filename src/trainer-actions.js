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
