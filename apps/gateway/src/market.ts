// Orient the two reserves toward the selected outcome before calling these functions.
export function buyShares(u: bigint, v: bigint, amount: bigint) {
  return amount + amount * u / (v + amount);
}

export function sellProceeds(u: bigint, v: bigint, shares: bigint) {
  let low = 0n;
  let high = shares < v ? shares : v - 1n;
  const product = u * v;
  // Both factors decrease on this interval. Find the last solvent payout.
  while (low < high) {
    const payout = (low + high + 1n) / 2n;
    if ((u + shares - payout) * (v - payout) >= product) low = payout;
    else high = payout - 1n;
  }
  return low;
}
