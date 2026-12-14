export interface Room {
  id: string
  room_number: number
  name: string
  base_price: number // Regular price (PHP)
  promo_price?: number | null // Promo price when a sale is active
  /**
   * What this room charges for breakfast — once a night, typed by the
   * desk in Settings (card k140). `null`/absent means the room does not sell
   * breakfast yet, and the booking form says so instead of charging ₱0.
   */
  breakfast_price?: number | null
  /**
   * Short stays: what the room charges for 3, 6 and 12 hours, typed by the desk in
   * Settings from the hotel's printed board. `null`/absent means the room is NOT
   * sold short — the dash on that board. The 22-hour price is the room's own
   * single price above, so a 22-hour stay needs nothing new.
   */
  hour3_price?: number | null
  hour6_price?: number | null
  hour12_price?: number | null
  capacity: number
  description: string
  image_url: string
}

export interface Venue {
  id: string
  /** `Gazebo`, `Vacation House`, `Garden Area`, `Pension House Exclusive` — a venue is a
   *  row in the database, so the name is whatever the row says. */
  name: string
  base_price: number // Regular price (PHP)
  promo_price?: number | null // Promo price when a sale is active
  capacity: number
  description: string
  image_url: string
  details: {
    chairs: number
    tables: number
    extras: string[]
    /**
     * The kinds of this venue the desk chooses between when booking it, each with its own
     * price a day (Sebastian, 2026-10-06: the Vacation House is ₱7,500; **Vacation House &
     * Ground** ₱10,000; **Exclusive**, all of it with everything that comes with it, ₱15,000).
     * `base_price` is the plain venue; a kind replaces it. A venue with no kinds is booked at
     * `base_price` and shows no choice. See `venueTypes.ts`.
     */
    types?: VenueType[]
  }
}

/**
 * One kind of a venue — `ground`, `Vacation House & Ground`, ₱10,000 a day. The label is what
 * the choice, the bill and the booking panel call it, so it says what the guest is taking:
 * the Vacation House **and** the ground, or `Exclusive` — all of it, with everything that
 * comes with it. `note` is the short fact under its price in the choice (`all included`).
 */
export interface VenueType {
  key: string
  label: string
  price: number
  note?: string
}

export type BookingSource = 
  | 'website' 
  | 'airbnb' 
  | 'booking_com' 
  | 'facebook' 
  | 'google_maps' 
  | 'manual'

// `cancelled` keeps the row (and its payments and receipts) but frees the room.
export type BookingStatus = 'pending' | 'confirmed' | 'blocked' | 'cancelled'

export interface BreakfastOrder {
  option: 'Bangsilog' | 'Lumpiasilog' | 'Cornsilog' | 'Hotsilog'
  quantity: number
  withCoffee: boolean
}

// A staff-editable breakfast menu item. Staff add/rename items and set each
// item's price in Settings → Rates (defaults: Bangsilog / Tapsilog / Longsilog).
export interface BreakfastMenuOption {
  name: string
  price: number
}

// One breakfast served on one stay day, recorded during the stay (not planned
// ahead). Charged per person and shown on the billing statement at check-out.
export interface BreakfastRecord {
  id: string
  date: string // YYYY-MM-DD the breakfast was served
  item: string // menu item name (e.g. 'Bangsilog')
  quantity: number // how many guests ate
  price: number // price per person at the time it was recorded
}

// What a room chose for breakfast on one morning (asked daily, the owner 2026-10-04).
// A record for the kitchen — NOT a charge: breakfast is charged once a night.
export interface BreakfastChoice {
  date: string // YYYY-MM-DD the breakfast is for
  items: { name: string; qty: number }[] // empty = asked, and the guest wanted nothing
  /** When the desk confirmed it with the guest (Serve, or Nothing). The kitchen's screen counts the
   *  wait from here. A later morning changed ahead of time has none: it is asked again on its day. */
  sent_at?: string
  /** When the kitchen said the breakfast was ready. Until then it is on the kitchen's screen. */
  ready_at?: string
  /** When the desk said it was brought to the room. Between ready and this, the room's
   *  cup on the calendar is green. */
  served_at?: string
}

export interface EquipmentRental {
  bigTableCount: number  // ₱150
  smallTableCount: number // ₱100
  chairCount: number     // ₱15
  mineralWaterCount: number // ₱35
  extraFoamCount?: number // ₱200
  extraPillowCount?: number // ₱50
  extraBlanketCount?: number // ₱50
  extraTowelCount?: number // ₱50
  tableCount?: number     // ₱150
  tentCount?: number      // ₱500
}

export interface EventAddons {
  fullBandAndLights?: boolean // ₱2,000
  stage?: boolean             // ₱2,000
  ledWall?: boolean           // ₱5,000
  payment_reference?: string
  /**
   * Which kind of the venue was booked (`VenueType.key`) — not an add-on and not charged as
   * one: it chooses the venue's price. It rides in this JSON because the column already
   * exists and every writer already carries it; no key means the plain venue.
   */
  venue_type?: string
  /**
   * Charges the desk writes on the bill itself — `Dinner · ₱300` (Sebastian, 2026-10-20: the
   * staff work on the billing statement, so they add to it there). In this JSON for the same
   * reason as `venue_type`: the column exists and every writer already carries it.
   */
  charges?: BillCharge[]
  /**
   * What the guest said about breakfast for the stay, when the desk and the guest talked about
   * it (Sebastian, 2026-11-01). In this JSON for the same reason as `venue_type`. It is a
   * starting point, never an order: each morning is still confirmed on its own.
   */
  breakfast_plan?: BreakfastPlan
  /**
   * An agency's breakfast price, kept on the booking it was sold at (2026-11-05) the way its room
   * price is kept in `contract_rate_override`, so the agency's price changing later does not
   * re-price this stay. None is the room's own `breakfast_price`.
   */
  breakfast_price?: number
  /**
   * Pension House Exclusive only: the rooms and venues already taken on its days, which stay and
   * come off its price (Sebastian, 2026-11-07: "if room 2 is occupied, then it should deduct 950
   * from the 20k"). Worked out on the bill (`exclusiveLess`) and kept, like a price agreed.
   */
  exclusive_less?: ExclusiveLess[]
}

/** One room or venue that stayed under an Exclusive: its price a night (or day) × the nights shared. */
export interface ExclusiveLess { unit: string; name: string; nights: number; price: number }

/** The food the guest would like, and when, in minutes after midnight. Neither is ever required. */
export interface BreakfastPlan {
  items: { name: string; qty: number }[]
  time?: number
}

/** One charge written on the bill by the desk: what for, how much, and the day it was put on. */
export interface BillCharge {
  id: string
  name: string
  amount: number
  /** `YYYY-MM-DD`, the day it was added. */
  date: string
  /** A catering line (2026-11-21): `amount` is `qty` heads × `price` a head, under the bill's own
   *  Catering band. Staff used to type a charge called "cater"; those still count as catering in Cash Flow. */
  kind?: 'catering'
  qty?: number
  price?: number
}

// Staff-applied discount. 'percent' takes a % (20% or 10%) off the stay;
// 'flat' is a fixed peso amount off the stay (the "custom" option).
// A bill can carry several, each with what it is for (Sebastian, 2026-10-29: "I should be able
// to add more than 1 discount … include notes in discounts"): `applied_discount` holds a list
// then, and older rows still hold one. Read it with `discountsOf` (utils/discounts.ts).
export interface AppliedDiscount {
  type: 'percent' | 'flat'
  value: number
  /** What it is for — `Senior citizen`, `PWD` — printed on the bill. */
  note?: string
}

// One payment receipt, created only after the guest actually pays. A booking
// can have many of these (one per payment), each with its own date & time.
export interface PaymentRecord {
  id: string
  amount: number
  method: string
  reference?: string
  paid_at: string // ISO date-time
  prepared_by?: string
  // Stored when the payment is recorded so the receipt keeps the same number
  // even if another payment is later removed (see utils/receiptNumber.ts).
  receipt_number?: string
  // One payment for several rooms is stored on every room with the FULL `amount`;
  // this is how much of it settled THIS room's bill. Absent = the whole amount
  // (a single-room payment, or one recorded before this was kept).
  share?: number
  // Set when the money was taken for order slips alone — a room guest paying for
  // their food before check-out. Their numbers (`OS-0007`), so the receipt and the
  // payments list say what was paid for.
  slips?: string[]
  // What the payment was for, in the desk's own words ("Deposit", "Dinner"), typed on the bill's
  // payment line (Sebastian, 2026-10-20). Printed on the bill's payments list and on the receipt.
  purpose?: string
  // Written in Cash Flow's "Write money in" rather than on the bill or at the till (#19, 2026-10-30):
  // an old booking's payment or a restaurant sale logged by hand. Money in marks it with a pen.
  by_hand?: boolean
  /** Catering payment logged in Cash Flow (standalone or linked to a booking). */
  catering?: boolean
  // Pesos the front desk took off a diner's order slip before taking the money (Sebastian,
  // 2026-10-24). `amount` is what was paid; the slip's lines keep their own prices.
  discount?: number
  // What the discount was for, as the bill words it: `Senior citizen (20%)` (2026-11-12).
  discount_note?: string
  // A payment typed wrong and fixed on the bill (Sebastian, 2026-10-24, the "Fixing a payment" mock's B):
  // what it said before each fix, so History can still show it. The receipt keeps its number and its day.
  fixes?: PaymentFix[]
}

export interface PaymentFix {
  amount: number
  method: string
  reference?: string
  purpose?: string
  /** The day it said it was paid, kept when the day was changed (2026-10-27). */
  paid_at?: string
  /** When it was fixed (ISO date-time). */
  at: string
}

export interface Companion {
  name: string
  nationality?: string
  /** `Male` or `Female`, the same words the guest's own Sex holds. Empty when not stated. */
  sex?: string
  breakfast?: boolean
}

/** Where a rescheduled booking was first booked, and when it last moved. */
export interface MovedFrom { check_in: string; check_out: string; at: string }

export interface Booking {
  id: string
  room_id?: string // Nullable if booking a venue
  venue_id?: string // Nullable if booking a room
  guest_name: string
  guest_email: string
  guest_phone: string
  guest_gender?: string
  guest_nationality?: string
  guest_address?: string
  birthdate?: string // Birth Date from the paper Guest Registration form
  check_in: string // YYYY-MM-DD
  check_out: string // YYYY-MM-DD
  source: BookingSource
  /** Which stay on a booking site's calendar link this is. Only the sync and `move_channel_ref` write it,
   *  and `update_booking` does not name it, so it is not in `toBookingRecord`. */
  channel_ref?: string
  status: BookingStatus
  payment_status?: 'unpaid' | 'downpayment' | 'paid'
  downpayment_paid: number // 50% downpayment
  payment_method?: string
  payment_reference?: string
  /**
   * What the guest agreed to pay when they booked — or that they agreed to nothing.
   *
   * `'deposit'` (the standard, half the stay) · `'full'` · `'custom'` (a typed figure),
   * and **`'reservation'`** — the owner's ruling, 2026-09-28: a room held for somebody
   * the staff personally know and trust, with **nothing paid and nothing agreed**. The
   * desk decides who qualifies; the app never checks. A reservation is settled **when
   * the guest arrives to check in**, through the same money gate as any other stay.
   *
   * **`'agency'`** (2026-10-04): the stay is billed to the agency, government office or
   * company on the booking, which pays by check or bank — often months later. Nothing is
   * taken at the desk and the guest checks in and out with the bill still open.
   *
   * No database change is needed: `bookings.payment_plan` is plain text with no CHECK
   * constraint, exactly so a new value costs no migration.
   */
  payment_plan?: 'deposit' | 'full' | 'custom' | 'reservation' | 'agency'
  /**
   * What the desk and the guest agreed the guest would pay now, in pesos
   * (card k130). Half the stay by default, but the desk may type any figure —
   * `undefined` means "work it out", which `amountToPayNow` does.
   */
  agreed_deposit?: number
  /**
   * Short stay: how many hours the room was taken for — 3, 6, 12 or 22. `undefined`
   * is an ordinary overnight booking. Its `check_out` is stored as the next day, but it
   * holds only the half-days of `bookingHalves` (`utils/halfDays.ts`, 2026-10-25).
   */
  stay_hours?: number
  /** The half of the day a short stay was booked for: 0 the morning, 1 the afternoon. */
  stay_half?: 0 | 1
  /** A short stay's check-in time on its check-in day, `HH:MM` (2026-12-02). Written only by
   *  `set_booking_stay_start`; once set, the stay holds every half it reaches (`bookingHalves`). */
  stay_start?: string
  balance_due: number      // Remaining 50% + rentals/addons + security deposit
  security_deposit: number // ₱500 flat
  breakfast_orders?: BreakfastOrder[]
  equipment_rentals?: EquipmentRental
  event_addons?: EventAddons
  companions?: Companion[]
  venue_excess_hours?: number
  venue_day_blocks?: number
  created_at: string // ISO date-time
  expires_at: string | null // ISO date-time for 30-min website locks
  partner_deal_id?: string
  company_name?: string
  /** The guest's institution (school, office…), printed on the bill. Bills nobody, changes no price. */
  institution?: string
  vehicle_plate?: string
  invoice_number?: string
  invoice_type?: 'folio' | 'billing'
  breakfast_included?: boolean
  breakfast_days?: string[]
  breakfast_records?: BreakfastRecord[]
  // Each morning's breakfast answer. Written only by its own small database function
  // (`set_booking_breakfast_choices`) and never sent by `update_booking`.
  breakfast_choices?: BreakfastChoice[]
  contract_rate_override?: number
  promo_applied?: boolean
  applied_discount?: AppliedDiscount | AppliedDiscount[]
  early_check_in_hours?: number
  late_check_out_hours?: number
  // Actual arrival/departure times recorded by the check-in / check-out button.
  actual_check_in?: string // ISO date-time
  actual_check_out?: string // ISO date-time
  // Ties the rooms of ONE booking together (see `utils/bookingGroup.ts`). Empty on a
  // one-room booking. Written only by `set_booking_group`, never by `update_booking`.
  group_id?: string
  // When the booking was cancelled. Set by the database; never sent back by the app.
  cancelled_at?: string // ISO date-time
  // Why it was cancelled — a quick reason and/or the desk's words. Written only by `cancel_booking`.
  cancel_note?: string
  // The dates it was first booked for, once its check-in day has moved (2026-10-29). Written only
  // by `set_booking_moved_from` (`utils/movedFrom.ts`), never by `update_booking`.
  moved_from?: MovedFrom
  // Blocked-date notes (maintenance / cleaning reason).
  notes?: string
  prepared_by?: string
  // Original paper log reference (kept when importing old bookings so staff
  // can find the physical log by its registration number / date).
  reference_number?: string
  registered_on?: string // YYYY-MM-DD date on the original paper log
  // One receipt per payment the guest made (populated only after they pay).
  payment_records?: PaymentRecord[]
}

// Where the guest sends a downpayment (GCash / bank). Defaults match the
// official Daweez Pension House form; editable in Settings → Rates.
export interface PaymentAccounts {
  gcashName: string
  gcashNumber: string
  bankName: string
  bankAccountName: string
  bankAccountNumber: string
  /**
   * A **second** bank account (the owner's ruling, 2026-09, from the hotel's real PGO
   * bill, which lists two): the agency statement prints both banks and the GCash number,
   * because a government office pays by whichever one its own paperwork names. Empty
   * fields simply drop the second account off the page.
   */
  bank2Name: string
  bank2AccountName: string
  bank2AccountNumber: string
}

// Editable rate settings (items staff can change: late/early check-in-out,
// breakfast, venue hourly, venue day-block, security deposit).
export interface RateConfig {
  lateEarlyRatePesos: number // ₱100/hour default; vacation house uses its own hourly rate
  lateEarlyCapHours: number  // after this many early/late hours the charge becomes 1 night (3)
  // Breakfast is priced per ROOM (`rooms.breakfast_price`, card k140). There is deliberately
  // no per-head figure here — see the note in `utils/rateConfig.ts`.
  breakfastMenu: BreakfastMenuOption[] // editable menu; each item has its own price
  venueHourlyRate: number    // ₱500/hour (vacation house late/early + venue excess hours)
  venueDayBlockHours: number // 6 hours per day block for Gazebo & Garden
  dayBlockRate: number       // price for one 6-hour day block (default = venue base_price)
  // The hours the Gazebo and the Garden are sold for (`utils/venueHours.ts`). 0 = not set:
  // a 6-hour stay falls back to the venue's own price, the aircon stay asks on the bar.
  gazebo6Price: number
  gazeboAirconPrice: number  // the Gazebo for 4 hours w/ aircon
  garden6Price: number
  securityDeposit: number    // ₱500
  standardCheckInTime: string  // 'HH:MM' local, default '14:00' (2 PM)
  standardCheckOutTime: string // 'HH:MM' local, default '12:00' (noon)
  // Extras / rental rates (per unit)
  foamRate: number        // ₱200/night
  pillowRate: number      // ₱50/night
  blanketRate: number     // ₱50/night
  towelRate: number       // ₱50/night
  bigTableRate: number    // ₱150
  smallTableRate: number  // ₱100
  chairRate: number       // ₱15
  mineralWaterRate: number // ₱35
  tentRate: number        // ₱500
  accommodationExtras: number // flat extras shown for Pension rooms + Vacation House
  venueExtras: number        // flat extras shown for Garden Area + Gazebo
}

export interface PartnerDeal {
  id: string
  name: string
  type: 'agency' | 'company' | 'government' | 'university' | 'other'
  tin?: string
  address?: string
  contact_no?: string
  email?: string
  vehicle_plate?: string
  breakfast_default: 'w/o' | 'with'
  contracted_rates: Record<string, number>
  /** One price a breakfast for every room this agency books; none is the room's own (2026-11-05). */
  breakfast_price?: number
  /** Where each price was last changed on a bill: a room or venue id, or `breakfast`. */
  price_from?: Record<string, PriceFrom>
  created_at: string
}

/** A price changed on a bill: which bill (none while it is a new booking) and the day. */
export interface PriceFrom { bill: string | null; on: string }

export interface SyncFeed {
  id: string
  room_id: string
  channel: 'airbnb' | 'booking_com'
  url: string
  last_synced: string | null // ISO date-time
}
