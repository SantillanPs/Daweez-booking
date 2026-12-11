import React, { createContext, useContext } from 'react'
import { Booking } from '../../types/booking'
import { BookingRequest } from '../../utils/bookingRequests'

export interface BookingRequestsContextValue {
  requests: BookingRequest[]
  openRequest: (r: BookingRequest) => void
  onBookedRef: React.MutableRefObject<((booking: Booking, openBill: boolean) => void) | null>
}

export const BookingRequestsContext = createContext<BookingRequestsContextValue | null>(null)

export function useBookingRequestsContext(): BookingRequestsContextValue {
  const ctx = useContext(BookingRequestsContext)
  if (!ctx) throw new Error('useBookingRequestsContext must be used within BookingRequestsProvider')
  return ctx
}
