export interface User {
  id: number;
  email: string;
  displayName: string;
  verified: boolean;
}

export interface Listing {
  id: number;
  sellerId: number;
  brand: string;
  size: number;
  description: string;
  salePrice: number | null;
  rentalPrice: number | null;
  rentalPrice14: number | null;
  rentalPrice21: number | null;
  lateFeePerDay: number | null;
  extraGapDays: number;
  availableFrom: string | null;
  availableTo: string | null;
  shipping: boolean;
  pickup: boolean;
  sold: boolean;
  photos: string[];
  createdAt: string;
}

export interface ListingDetail extends Listing {
  seller: { id: number; displayName: string; verified: boolean };
  booked: { start: string; end: string }[];
}

export interface Profile {
  id: number;
  displayName: string;
  verified: boolean;
  listings: Listing[];
  reviews: unknown[];
}

export type OrderStatus = "paid" | "shipped" | "delivered" | "disputed" | "completed";

export interface Order {
  id: number;
  kind: "buy" | "rent";
  listingId: number;
  listing: { brand: string; size: number; photo: string | null };
  buyer: { id: number; displayName: string };
  seller: { id: number; displayName: string };
  start: string | null;
  end: string | null;
  delivery: "shipping" | "pickup";
  itemPrice: number;
  shippingPrice: number;
  serviceFee: number;
  total: number;
  commission: number;
  sellerPayout: number;
  status: OrderStatus;
  deliveredAt: string | null;
  releaseAt: string | null;
  returnedOn: string | null;
  lateFee: number;
  problem: string | null;
  pickupCode: string | null;
  createdAt: string;
}

export interface Quote {
  itemPrice: number;
  shippingPrice: number;
  serviceFee: number;
  total: number;
}

export interface OrderRequest {
  listingId: number;
  kind: "buy" | "rent";
  delivery: "shipping" | "pickup";
  start?: string;
  end?: string;
}

export interface Conversation {
  id: number;
  listing: { id: number; brand: string; photo: string | null };
  other: { id: number; displayName: string };
  lastMessage: { body: string; senderId: number; createdAt: string } | null;
  unread: number;
  updatedAt: string;
}

export interface Message {
  id: number;
  conversationId: number;
  senderId: number;
  body: string;
  createdAt: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin" };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const res = await fetch(url, init);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "Something went wrong.");
  return data as T;
}

export const api = {
  me: () => call<User>("GET", "/api/me"),
  signup: (body: { email: string; password: string; displayName: string }) =>
    call<User>("POST", "/api/auth/signup", body),
  login: (body: { email: string; password: string }) => call<User>("POST", "/api/auth/login", body),
  logout: () => call<void>("POST", "/api/auth/logout"),
  profile: (id: number) => call<Profile>("GET", `/api/users/${id}`),
  listings: (query: URLSearchParams) => call<Listing[]>("GET", `/api/listings?${query}`),
  listing: (id: number) => call<ListingDetail>("GET", `/api/listings/${id}`),
  createListing: (body: unknown) => call<Listing>("POST", "/api/listings", body),
  updateListing: (id: number, body: unknown) => call<Listing>("PATCH", `/api/listings/${id}`, body),
  quote: (req: OrderRequest) =>
    call<Quote>("GET", `/api/orders/quote?${new URLSearchParams(Object.entries(req).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`),
  placeOrder: (req: OrderRequest) => call<Order>("POST", "/api/orders", req),
  orders: () => call<{ buying: Order[]; selling: Order[] }>("GET", "/api/orders"),
  markShipped: (id: number) => call<Order>("POST", `/api/orders/${id}/shipped`),
  confirmPickup: (id: number, code: string) => call<Order>("POST", `/api/orders/${id}/pickup`, { code }),
  reportProblem: (id: number, reason: string) => call<Order>("POST", `/api/orders/${id}/problem`, { reason }),
  recordReturn: (id: number, returnedOn: string) => call<Order>("POST", `/api/orders/${id}/returned`, { returnedOn }),
  simulateDelivered: (id: number) => call<Order>("POST", `/api/simulate/orders/${id}/delivered`),
  startConversation: (listingId: number, buyerId?: number) =>
    call<Conversation>("POST", "/api/conversations", { listingId, buyerId }),
  conversations: () => call<Conversation[]>("GET", "/api/conversations"),
  thread: (id: number) => call<{ conversation: Conversation; messages: Message[] }>("GET", `/api/conversations/${id}/messages`),
  sendMessage: (id: number, body: string) => call<Message>("POST", `/api/conversations/${id}/messages`, { body }),
  /** Shrinks each photo, then sends them one per request (the host refuses bodies over 4.5 MB). */
  uploadPhotos: async (id: number, files: File[]) => {
    let listing: Listing | undefined;
    for (const f of files) {
      const form = new FormData();
      form.append("photos", await shrinkPhoto(f));
      listing = await call<Listing>("POST", `/api/listings/${id}/photos`, form);
    }
    return listing!;
  },
};

const MAX_PHOTO_SIDE = 2000;

/**
 * Makes a photo at most 2000px on its longest side, saved as JPEG.
 * Small photos, and anything the browser can't read, are sent as they are.
 */
async function shrinkPhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= 1024 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** 90000 -> "$900"; 12550 -> "$125.50" */
export function money(cents: number): string {
  const dollars = cents / 100;
  return dollars.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  });
}

/** "900" or "900.5" -> 90000 / 90050; blank -> null; invalid -> NaN */
export function toCents(input: string): number | null {
  const s = input.trim().replace(/[$,]/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

export const SIZES = Array.from({ length: 16 }, (_, i) => i * 2); // US 0, 2, ... 30

/** "2027-06-04" -> "Jun 4, 2027" */
export const formatDate = (s: string) =>
  new Date(`${s}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Days in a booking, counting both ends. */
export const bookingDays = (start: string, end: string) =>
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
