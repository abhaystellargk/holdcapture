/** Most the agent lets a job hold, and the API's price per unit (base units, 7 decimals). */
export const AGENT_HOLD = 5_000_000n;
export const UNIT_PRICE = 137_000n;
/** The two tries that must be refused: a charge above the hold, and an API asking for a hold above the agent's limit. */
export const OVERCHARGE = 6_000_000n;
export const PRICIER_HOLD = 20_000_000n;
