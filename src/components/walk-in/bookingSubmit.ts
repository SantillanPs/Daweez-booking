import { Booking, EventAddons } from '../../types/booking'
import { isRoomAvailable, isVenueRangeAvailable } from '../../utils/availability'
import { recordBookingPayment } from './bookingPayment'
import { BookingSubmitParams, BookingSubmitResult } from './bookingSubmitTypes'
import { editedMoney } from './bookingEditMoney'
import { randomUUID } from '../../utils/helpers'
import { unitOfLine } from '../../utils/bookingGroup'
import { setBookingGroup } from '../../utils/db'
import { moveChannelRef } from '../../utils/channelStay'

// The param and result shapes live in `bookingSubmitTypes`, and the payment logic in
// `bookingPayment` — both split out to keep this file inside the 300-line limit.
export type { BookingSubmitParams, BookingSubmitResult } from './bookingSubmitTypes'

/**
 * A venue booking's `event_addons` with the chosen KIND of venue (Ground, Exclusive) in it —
 * or without one when the plain venue is chosen. Whatever else is already in there is kept.
 * A correction that takes the kind back off must send the rest (an empty `{}` at the least):
 * sending nothing keeps what the booking has, so the kind would never come off.
 */
function withVenueType(existing: EventAddons | undefined, kind: string | undefined): EventAddons | undefined {
  const rest: EventAddons = { ...(existing || {}) }
  delete rest.venue_type
  if (kind) return { ...rest, venue_type: kind }
  return existing ? rest : undefined
}

// Collision-check every selected unit, then create/update one booking per room
// and per venue, cancelling any edit-mode bookings the user removed.
export async function submitBookingForm(p: BookingSubmitParams): Promise<BookingSubmitResult> {
  // 1. Run collision checks for all selected units on their respective dates
  for (const [key, sel] of Object.entries(p.unitSelections)) {
    const id = unitOfLine(key)
    const isRoom = sel.type === 'room'
    // A guest gone early no longer holds the nights they left, which may be sold now.
    const rowId = key.split('~')[1]
    const row = p.editingBookings?.find(eb => (rowId ? eb.id === rowId : (isRoom ? eb.room_id : eb.venue_id) === id))
    const facts = { ...p, actual_check_out: row?.actual_check_out }
    if (isRoom) {
      if (!isRoomAvailable(id, sel.checkIn, sel.checkOut, p.activeBookings, undefined, facts)) {
        const roomNum = p.rooms.find(r => r.id === id)?.room_number || id
        return { ok: false, error: `Room ${roomNum} is already booked for the selected dates.` }
      }
    } else {
      if (!isVenueRangeAvailable(id, sel.checkIn, sel.checkOut, p.activeBookings, undefined, facts)) {
        const venueName = p.venues.find(v => v.id === id)?.name || id
        return { ok: false, error: `Venue ${venueName} is already reserved for the selected dates.` }
      }
    }
  }

  const cleanGuestName = p.formGuestName.trim() || (p.bookingType === 'partner' && p.formPartnerDealId ? `${p.partnerDeals.find(d => d.id === p.formPartnerDealId)?.name || 'Corporate'} Guest` : '')
  if (p.bookingStatus !== 'blocked' && !cleanGuestName && p.bookingType === 'individual') {
    return { ok: false, error: 'Guest name is required.' }
  }

  // Correcting a booking: the database keeps the old value of these two when it is sent
  // nothing, so a removed discount or an emptied companion list has to be sent as an
  // empty one — otherwise taking a discount off in the form silently did nothing.
  const isEdit = !!p.editingBookings
  const given = p.discounts.filter(d => d.value > 0)
  const appliedDiscounts = given.length > 0 ? given : isEdit ? [] : undefined
  // The bill's discounts sit whole on its first row and come off every stay on it (`settleBill`,
  // 2026-11-07); the other rows hold none.
  const firstKey = [...p.formRoomIds, ...p.formVenueIds][0]
  const discounts: Record<string, typeof appliedDiscounts> = { [firstKey]: appliedDiscounts }
  const discountOf = (key: string) => discounts[key] ?? (appliedDiscounts ? [] : undefined)
  const companions = p.bookingType === 'partner'
    ? undefined
    : (p.formCompanions.length > 0 ? p.formCompanions : (isEdit ? [] : undefined))

  // The agreed figure is for the whole booking. Written onto every room of a several-room
  // booking it made each room ask for the group's deposit (₱2,000 on a ₱1,800 room), so
  // it is only stored when one unit is booked; otherwise each room works out its own half.
  const agreedDeposit = Object.keys(p.unitSelections).length > 1 ? undefined : (p.formAgreedDeposit || undefined)

  // SEVERAL ROOMS, ONE BOOKING: every room made here carries the same group mark, so the
  // bill, the edit form and the booking panel treat them as one booking afterwards.
  // Correcting an existing group keeps its mark; a room added to a one-room booking
  // starts one.
  const severalUnits = Object.keys(p.unitSelections).length > 1
  const groupId = p.editingBookings?.find(eb => eb.group_id)?.group_id
    || (severalUnits ? 'grp-' + randomUUID() : undefined)
  // One booking, one bill number: every room and venue in a group shares the same invoice_number.
  // In edit mode, keep the existing bill's number (even when adding new rooms/venues).
  // For a new multi-room booking, the first row gets the fresh number and the rest reuse it.
  let sharedInvoiceNumber: string | undefined =
    p.formInvoiceNumber || p.editingBookings?.find(eb => eb.invoice_number)?.invoice_number || undefined

  // Charges written on the bill go on the first unit. A correction from the bill sends
  // every unit what it now holds — the first all of them, the rest none — or a charge
  // taken off came back from the saved row.
  let firstUnit = true
  const firstCharges = (): EventAddons | undefined => {
    if (!p.formCharges) return undefined
    const mine = firstUnit ? p.formCharges : []
    firstUnit = false
    return mine.length > 0 || isEdit ? { charges: mine } : undefined
  }

  const createdBookings: Booking[] = []
  const processedBookingIds = new Set<string>()
  // The saved row a line is: the one its key names (`id~row`, the same room or venue on the bill
  // again), else the one of that unit no other line names.
  const named = new Set(Object.keys(p.unitSelections).map(k => k.split('~')[1]).filter(Boolean))
  const onBill = new Set(Object.keys(p.unitSelections).map(unitOfLine))
  const free = (eb: Booking) => !named.has(eb.id) && !processedBookingIds.has(eb.id)
  // A room changed on the bill (Room 2 → Room 4) is the same stay moved: it takes the row whose room
  // left the bill, so the bill keeps its number and its payments. Made a new row, the old one was
  // deleted and its deposit was left under a bill that no longer existed (found 2026-11-22).
  const rowFor = (key: string, field: 'room_id' | 'venue_id') => {
    const [id, row] = key.split('~')
    if (row) return p.editingBookings?.find(eb => eb.id === row)
    return p.editingBookings?.find(eb => eb[field] === id && free(eb))
      ?? p.editingBookings?.find(eb => eb[field] && !onBill.has(eb[field]!) && free(eb))
  }

  try {
    // If a single-unit booking is becoming a multi-unit group, stamp `groupId` onto its existing
    // row(s) up front so any newly inserted room/venue can share its `invoice_number` immediately.
    if (groupId && p.editingBookings) {
      for (const eb of p.editingBookings) {
        if (eb.group_id !== groupId) await setBookingGroup(eb.id, groupId)
      }
    }

    // 2. Loop to create or update room bookings
    let isFirstRoom = true
    for (const key of Array.from(p.formRoomIds)) {
      const sel = p.unitSelections[key]
      const roomId = unitOfLine(key)
      const rentals = (p.bookingType === 'partner' || !isFirstRoom) ? undefined : {
        bigTableCount: 0,
        smallTableCount: 0,
        chairCount: 0,
        mineralWaterCount: 0,
        extraFoamCount: p.formExtraFoam,
        extraPillowCount: p.formExtraPillow,
        extraBlanketCount: p.formExtraBlanket,
        extraTowelCount: p.formExtraTowel
      }
      isFirstRoom = false

      const deal = p.partnerDeals.find(d => d.id === p.formPartnerDealId)
      const contractedPrice = deal?.contracted_rates[roomId]

      const existingBooking = rowFor(key, 'room_id')
      if (existingBooking) processedBookingIds.add(existingBooking.id)

      const b = await p.createManualBooking({
        id: existingBooking?.id,
        invoiceNumber: sharedInvoiceNumber,
        groupId,
        roomId,
        guestName: cleanGuestName,
        guestEmail: p.formGuestEmail || (deal?.email || 'admin@daweez-booking.vercel.app'),
        guestPhone: p.formGuestPhone || (deal?.contact_no || 'None'),
        guestGender: p.formGuestGender || undefined,
        guestNationality: p.formGuestNationality || undefined,
        guestAddress: p.formGuestAddress || undefined,
        birthdate: p.formBirthdate || undefined,
        preparedBy: p.formPreparedBy || undefined,
        appliedDiscount: discountOf(key),
        venueDayBlocks: p.venueDayBlocks,
        notes: p.formBlockNotes.trim() || undefined,
        checkIn: sel.checkIn,
        checkOut: sel.checkOut,
        source: p.bookingType === 'partner' ? 'manual' : p.formSource,
        status: p.bookingStatus,
        equipmentRentals: rentals,
        agreedDeposit,
        companions,
        partnerDealId: p.formPartnerDealId || undefined,
        companyName: p.formCompanyName || undefined,
        institution: p.formInstitution || undefined,
        vehiclePlate: p.formVehiclePlate || undefined,
        // Breakfast belongs to the ROOM (card k140): the row is marked when the desk
        // tapped that room's chip, and the charge is ₱150 × the room's beds.
        // Charges written on the bill go on the first unit, as on the bill itself.
        // The breakfast plan belongs to this room, so it goes on its own row.
        // An agency's breakfast price rides on the room too, so its stay keeps the price it was sold at.
        eventAddons: ((c, plan, bf) => (c || plan || bf !== undefined) ? { ...existingBooking?.event_addons, ...c, ...(plan && { breakfast_plan: plan }), ...(bf !== undefined && { breakfast_price: bf || undefined }) } : undefined)(firstCharges(), p.formBreakfastPlans?.[key], p.formBreakfastPrice),
        breakfastOrders: undefined,
        // The bill's switches decide; an agency that always has breakfast turns them all on
        // there, and the desk can turn one off (2026-10-25).
        breakfastIncluded: p.formBreakfastRoomIds.includes(key),
        breakfastDays: p.formBreakfastDays ? p.formBreakfastDays[key] || [] : undefined,
        contractRateOverride: p.formRates ? (p.formRates[key] || contractedPrice || undefined) : contractedPrice || (existingBooking && !existingBooking.partner_deal_id ? existingBooking.contract_rate_override : undefined),
        paymentMethod: p.formPaymentMethod || undefined,
        paymentReference: p.formPaymentReference || undefined,
        paymentPlan: p.bookingStatus === 'blocked' ? undefined : p.formPaymentPlan,
        ...editedMoney(p, existingBooking),
        // Hours changed or taken off on the bill; none sent keeps the saved ones.
        earlyCheckInHours: p.formHours?.[key]?.early,
        lateCheckOutHours: p.formHours?.[key]?.late,
        stayHours: p.stay_hours || undefined,
        stayHalf: p.stay_hours ? p.stay_half : undefined,
        stayStart: p.stay_hours ? p.stay_start : undefined
      })
      if (!sharedInvoiceNumber && b.invoice_number) sharedInvoiceNumber = b.invoice_number
      createdBookings.push(b)
    }

    // 3. Loop to create or update venue bookings
    // Extras are entered once for the whole group, so they belong on the FIRST
    // venue only — the same rule the rooms loop above uses.
    let isFirstVenue = true
    for (const key of Array.from(p.formVenueIds)) {
      const sel = p.unitSelections[key]
      const venueId = unitOfLine(key)
      const rentals = (p.bookingType === 'partner' || !isFirstVenue) ? undefined : {
        bigTableCount: p.formBigTable || 0,
        smallTableCount: p.formSmallTable || 0,
        chairCount: p.formChairs,
        mineralWaterCount: p.formMineralWater || 0,
        tableCount: p.formEventTable,
        tentCount: p.formEventTent
      }
      const reqAddons = isFirstVenue ? p.formEventAddons : undefined
      isFirstVenue = false
      const existingBooking = rowFor(key, 'venue_id')
      if (existingBooking) processedBookingIds.add(existingBooking.id)

      const deal = p.partnerDeals.find(d => d.id === p.formPartnerDealId)
      const contractedPrice = deal?.contracted_rates[venueId]
      const kind = withVenueType(existingBooking?.event_addons, p.formVenueTypes[key])
      const charges = firstCharges()
      const less = p.formExclusiveLess?.[key]
      const mergedAddons: EventAddons | undefined = (kind || charges || less || reqAddons)
        ? { ...kind, ...charges, ...(reqAddons || {}), ...(less ? { exclusive_less: less } : {}) }
        : undefined
      const eventAddons = mergedAddons && Object.keys(mergedAddons).length > 0 ? mergedAddons : undefined

      const b = await p.createManualBooking({
        id: existingBooking?.id,
        invoiceNumber: sharedInvoiceNumber,
        groupId,
        venueId,
        guestName: cleanGuestName,
        guestEmail: p.formGuestEmail || (deal?.email || 'admin@daweez-booking.vercel.app'),
        guestPhone: p.formGuestPhone || (deal?.contact_no || 'None'),
        guestGender: p.formGuestGender || undefined,
        guestNationality: p.formGuestNationality || undefined,
        guestAddress: p.formGuestAddress || undefined,
        birthdate: p.formBirthdate || undefined,
        preparedBy: p.formPreparedBy || undefined,
        eventAddons,
        appliedDiscount: discountOf(key),
        venueDayBlocks: p.venueDayBlocks,
        notes: p.formBlockNotes.trim() || undefined,
        checkIn: sel.checkIn,
        checkOut: sel.checkOut,
        source: p.bookingType === 'partner' ? 'manual' : p.formSource,
        status: p.bookingStatus,
        equipmentRentals: rentals,
        agreedDeposit,
        companions,
        partnerDealId: p.formPartnerDealId || undefined,
        companyName: p.formCompanyName || undefined,
        institution: p.formInstitution || undefined,
        vehiclePlate: p.formVehiclePlate || undefined,
        contractRateOverride: p.formRates ? (p.formRates[key] || contractedPrice || undefined) : contractedPrice || (existingBooking && !existingBooking.partner_deal_id ? existingBooking.contract_rate_override : undefined),
        paymentMethod: p.formPaymentMethod || undefined,
        paymentReference: p.formPaymentReference || undefined,
        paymentPlan: p.bookingStatus === 'blocked' ? undefined : p.formPaymentPlan,
        venueExcessHours: p.formVenueExcessHours,
        ...editedMoney(p, existingBooking),
        earlyCheckInHours: p.formHours?.[key]?.early,
        lateCheckOutHours: p.formHours?.[key]?.late,
        // The Gazebo and the Garden are sold by the hour too (2026-10-20).
        stayHours: p.stay_hours || undefined,
        stayHalf: p.stay_hours ? p.stay_half : undefined,
        stayStart: p.stay_hours ? p.stay_start : undefined
      })
      if (!sharedInvoiceNumber && b.invoice_number) sharedInvoiceNumber = b.invoice_number
      createdBookings.push(b)
    }

    // 4. Cancel any bookings from editingBookings that were NOT processed (i.e. removed by user)
    if (p.editingBookings) {
      for (const eb of p.editingBookings) {
        if (!processedBookingIds.has(eb.id)) {
          try {
            // A room taken off the booking: kept as Cancelled when money was recorded
            // on it (the receipt must survive), simply removed when it held none.
            const heldMoney = Number(eb.downpayment_paid || 0) > 0 || (eb.payment_records || []).length > 0
            // A booking site's stay swapped to another room is the same stay: the link goes with
            // it, or the next sync would add it a second time.
            const swappedTo = eb.channel_ref ? createdBookings.find(b => !p.editingBookings?.some(e => e.id === b.id) && !b.channel_ref) : undefined
            if (swappedTo) { await moveChannelRef(eb.id, swappedTo.id); swappedTo.channel_ref = eb.channel_ref }
            // Taken off with nowhere to go, it is kept as Cancelled so the sync does not bring it back.
            if (heldMoney || (eb.channel_ref && !swappedTo)) await p.cancelBooking(eb.id)
            else await p.deleteBooking(eb.id)
          } catch (err) {
            console.error('Failed to cancel removed booking:', eb.id, err)
          }
        }
      }
    }

    // 5. **Take the money** (the owner's ruling, 2026-09-29). The form records the payment
    //    as well as creating the booking, because that is what the desk really does: the
    //    guest is asked deposit or full pay and how they will pay, the desk enters both, and
    //    the form waits for the GCash reference before it will finish.
    //
    //    Skipped in three cases, each deliberate:
    //      · **a blocked date** — nothing is being sold, so nothing is paid;
    //      · **a Reservation** (`receivedAmount` is 0) — a hold agrees to nothing, and it
    //        still finishes on the plan alone and prints the billing statement;
    //      · **edit mode** — correcting an existing booking must never take money again.
    //        Money on a saved booking is added from its quick view, which is what prints
    //        that payment's receipt.
    //
    //    A failed write throws, and the catch below cancels every booking just created — so
    //    the form can never finish on a booking whose payment did not land.
    const takesMoney = p.receivedAmount > 0 && p.bookingStatus !== 'blocked' && !p.editingBookings
    let finalBookings = createdBookings

    if (takesMoney) {
      const recorded = await recordBookingPayment({
        bookings: createdBookings,
        // So the receipt number is not already on another payment this month.
        allBookings: p.allBookings,
        received: p.receivedAmount,
        method: p.formPaymentMethod,
        reference: p.formPaymentReference,
        plan: p.formPaymentPlan,
        purpose: p.formPaymentPurpose,
        updateBooking: p.updateBooking,
      })
      finalBookings = recorded
    }

    return { ok: true, bookings: finalBookings }
  } catch (err: unknown) {
    // Rollback successfully created bookings on failure
    for (const b of createdBookings) {
      try {
        // Never a cancellation: these rows should not exist at all.
        if (!p.editingBookings?.some(eb => eb.id === b.id)) await p.deleteBooking(b.id)
      } catch (rollbackErr) {
        console.error('Failed to rollback booking:', b.id, rollbackErr)
      }
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Booking failed — possible date overlap.' }
  }
}