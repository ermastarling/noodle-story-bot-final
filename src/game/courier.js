import { loadStaffContent } from "../content/index.js";

export const COURIER_STAFF_ID = "noodle_courier";
const courier = loadStaffContent().staff_members[COURIER_STAFF_ID];

export const COURIER_COPY = Object.freeze({
  served: (count) => (count === 1 ? "Noodle Courier Served a bowl to 1 regular." : `Noodle Courier Served bowls to ${count} regulars.`),
  noMatch: "## No Deliveries Ready\nNo cooked bowls in your inventory match an available order.",
  slotsFull: "## Order Slots Full\nYour Courier can't accept more orders while your active order slots are full. Serve or cancel an accepted order first.",
  unconfirmed: "## Delivery Could Not Be Confirmed\nSome delivery results could not be confirmed. Check the order board and your bowl inventory before trying again."
});

export function getCourierLevel(player) {
  return Math.max(0, Math.min(courier.max_level, Math.floor(Number(player?.staff_levels?.[COURIER_STAFF_ID]) || 0)));
}

// Training Manuals do not raise this: the batch size is fixed per level.
export function getCourierOrderLimit(player) {
  return getCourierLevel(player) * courier.effects_per_level.courier_orders_per_trip;
}

const compareIds = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Accepted orders in delivery order: the one that runs out first, then the one accepted first.
export function sortAcceptedForCourier(accepted) {
  const expiry = (entry) => (entry?.expires_at ? Number(entry.expires_at) : Infinity);
  const byExpiry = (a, b) => (expiry(a) === expiry(b) ? 0 : expiry(a) - expiry(b));
  return Object.entries(accepted ?? {}).sort(([aId, a], [bId, b]) => byExpiry(a, b)
    || (Number(a?.accepted_at) || 0) - (Number(b?.accepted_at) || 0)
    || compareIds(aId, bId));
}

export function sortBoardForCourier(orders) {
  return [...orders].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0) || compareIds(a.order_id, b.order_id));
}
