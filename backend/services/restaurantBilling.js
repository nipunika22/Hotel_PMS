const cents = value => Math.round(Number(value || 0) * 100);
const collectedStatuses = new Set(["completed", "partially_refunded", "refunded", "posted_to_folio"]);

function rawAllocations(payment) {
  if (Array.isArray(payment.restaurantOrderAllocations) && payment.restaurantOrderAllocations.length) {
    return payment.restaurantOrderAllocations.map(row => ({ restaurantOrder: String(row.restaurantOrder), amount: cents(row.amount) }));
  }
  return payment.restaurantOrder ? [{ restaurantOrder: String(payment.restaurantOrder), amount: cents(payment.amount) }] : [];
}

// Refunds reduce the last allocated order first. This keeps a partial refund
// deterministic without rewriting the original payment allocation history.
function settledAllocations(payment) {
  if (!collectedStatuses.has(payment.paymentStatus)) return [];
  const rows = rawAllocations(payment);
  let refund = cents(payment.refundAmount);
  for (let index = rows.length - 1; index >= 0 && refund > 0; index -= 1) {
    const deduction = Math.min(rows[index].amount, refund);
    rows[index].amount -= deduction;
    refund -= deduction;
  }
  return rows.filter(row => row.amount > 0);
}

function orderBalances(orders, payments) {
  const paid = new Map();
  for (const payment of payments) {
    for (const allocation of settledAllocations(payment)) {
      paid.set(allocation.restaurantOrder, (paid.get(allocation.restaurantOrder) || 0) + allocation.amount);
    }
  }
  return orders.map(order => {
    const id = String(order._id);
    const total = cents(order.total);
    const amountPaid = Math.min(total, paid.get(id) || 0);
    return { order, total, amountPaid, balanceDue: Math.max(0, total - amountPaid) };
  });
}

function allocatePayment(orders, payments, amount) {
  let remaining = cents(amount);
  const balances = orderBalances(orders, payments);
  const allocations = [];
  for (const row of balances) {
    if (!remaining) break;
    const applied = Math.min(remaining, row.balanceDue);
    if (applied) allocations.push({ restaurantOrder: row.order._id, amount: applied / 100 });
    remaining -= applied;
  }
  if (remaining) return null;
  return allocations;
}

module.exports = { cents, collectedStatuses, rawAllocations, settledAllocations, orderBalances, allocatePayment };
