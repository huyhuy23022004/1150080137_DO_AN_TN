import type { NavigatorScreenParams } from '@react-navigation/native';
import type { Trip } from '../types/trip';

export type ScanTripSummary = Pick<Trip, 'ma_chuyen' | 'ten_tuyen' | 'thoi_gian_xuat_ben' | 'bien_so_xe'>;

export type PassengerTabParamList = {
  Search: undefined;
  MyTickets: undefined;
  Profile: undefined;
};

export type DriverTabParamList = {
  DriverHome: undefined;
  DriverProfile: undefined;
};

export type AppStackParamList = {
  Search: undefined;
  TripDetail: { tripId: number };
  Login: undefined;
  Register: undefined;
  ForgotPassword: undefined;
  PassengerTabs: NavigatorScreenParams<PassengerTabParamList> | undefined;
  SeatSelection: { tripId: number };
  BookingCheckout: {
    tripId: number;
    seatCodes: string[];
    ownerRef: string;
    holdIds?: Record<string, string>;
  };
  PaymentWebView: { bookingId: string; paymentUrl: string };
  BookingDetail: { bookingId: string };
  TicketDetail: { ticketId: string };
  EditProfile: undefined;
  ChangePassword: undefined;
  DriverTabs: NavigatorScreenParams<DriverTabParamList> | undefined;
  DriverTripDetail: { tripId: number };
  DriverScan:
    | { tripId: number; mode?: never; summary?: ScanTripSummary }
    | { mode: 'all'; tripId?: never; summary?: never };
};
