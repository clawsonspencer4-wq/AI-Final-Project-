import { randomBytes } from "node:crypto";

/**
 * Everything the site needs from a payment company. Stripe Connect will be one
 * implementation; SimulatedPayments is the other (tests, and until keys exist).
 */
export interface Payments {
  /** Takes money from the buyer into the site's balance. Returns a reference. */
  charge(amount: number, description: string): Promise<string>;
  /** Sends money from the site's balance to a seller. Returns a reference. */
  payout(sellerId: number, amount: number, description: string): Promise<string>;
}

export interface PaymentEvent {
  type: "charge" | "payout";
  amount: number;
  sellerId?: number;
  description: string;
  ref: string;
}

/** Records what would have happened. Never moves real money. */
export class SimulatedPayments implements Payments {
  events: PaymentEvent[] = [];

  constructor(private log = false) {}

  async charge(amount: number, description: string): Promise<string> {
    const ref = `sim_ch_${randomBytes(6).toString("hex")}`;
    this.record({ type: "charge", amount, description, ref });
    return ref;
  }

  async payout(sellerId: number, amount: number, description: string): Promise<string> {
    const ref = `sim_po_${randomBytes(6).toString("hex")}`;
    this.record({ type: "payout", amount, sellerId, description, ref });
    return ref;
  }

  private record(e: PaymentEvent) {
    this.events.push(e);
    if (this.log) console.log(`[simulated payment] ${e.type} $${(e.amount / 100).toFixed(2)}: ${e.description}`);
  }
}
