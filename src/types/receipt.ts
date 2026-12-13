export type ServiceTemplateId =
  | 'uber_cab'
  | 'uber_parcel'
  | 'rapido_cab'
  | 'rapido_parcel';

export type LocationPrecision =
  | 'confirmed'
  | 'approximate'
  | 'manual'
  | 'current_location';

export interface LocationPoint {
  address: string;
  lat: number | null;
  lng: number | null;
  precision: LocationPrecision;
  placeId?: string;
  landmarkNote?: string;
}

export interface RouteCalculationResult {
  encodedPolyline: string;
  path: Array<{ lat: number; lng: number }>;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationMinutes: number;
  travelModeRequested: 'DRIVE' | 'TWO_WHEELER';
  travelModeUsed: 'DRIVE' | 'TWO_WHEELER';
  fallbackApplied: boolean;
  fallbackReason?: string;
  viewport?: {
    southwest: { lat: number; lng: number };
    northeast: { lat: number; lng: number };
  };
  computedAt: string;
}

export interface ReceiptFormData {
  templateId: ServiceTemplateId;
  passengerName: string;
  passengerNameLocked: boolean;
  paymentMethod: 'Cash';
  totalAmountStr: string;
  suggestedFareStr: string;
  bookingFeeEnabled: boolean;
  bookingFeeStr: string;
  waitingFeeEnabled: boolean;
  waitingFeeStr: string;
  otherChargeEnabled: boolean;
  otherChargeLabel: string;
  otherChargeStr: string;
  pickup: LocationPoint;
  drop: LocationPoint;
  tripDate: string; // YYYY-MM-DD
  bookingTime: string; // HH:mm
  pickupTime: string; // HH:mm
  dropTime: string; // HH:mm
  paymentTime: string; // HH:mm
  distanceSource: 'calculated' | 'manual';
  manualDistanceKmStr: string;
  manualDurationMinutesStr: string;
  driverName: string;
  deliveryPartnerName: string;
  vehicleReg: string;
  driverRatingStr: string;
  issuedOnBehalfOf: string;
  mapSource: 'google_maps';
}

export interface GeneratedRecordSnapshot {
  form: ReceiptFormData;
  route: RouteCalculationResult | null;
  staticMapUrl: string | null;
  generatedAt: string;
  computedTotal: number;
  distanceKm: number;
  durationMinutes: number;
}

export interface ServiceDefinition {
  id: ServiceTemplateId;
  provider: 'Uber' | 'Rapido';
  serviceType: string;
  vehicleCategory: string;
  supported: boolean;
  unavailableReason?: string;
  travelMode: 'DRIVE' | 'TWO_WHEELER';
  referencePdfPath?: string;
}

export const SERVICE_DEFINITIONS: Record<ServiceTemplateId, ServiceDefinition> = {
  uber_cab: {
    id: 'uber_cab',
    provider: 'Uber',
    serviceType: 'Uber Cab',
    vehicleCategory: 'Uber Go AC',
    supported: true,
    travelMode: 'DRIVE',
    referencePdfPath: '/assets/aistudio/receipt_f2582b69-8eeb-4e0b-be5f-1961d20f153d_f043b979.pdf',
  },
  uber_parcel: {
    id: 'uber_parcel',
    provider: 'Uber',
    serviceType: 'Uber Parcel',
    vehicleCategory: 'Parcel Bike',
    supported: true,
    travelMode: 'TWO_WHEELER',
    referencePdfPath: '/assets/aistudio/receipt_b7c6cc1b-1472-4f8f-bce5-9b55461e2674_d0f24ce0.pdf',
  },
  rapido_cab: {
    id: 'rapido_cab',
    provider: 'Rapido',
    serviceType: 'Rapido Cab',
    vehicleCategory: 'Cab Economy',
    supported: false,
    unavailableReason:
      'Rapido Cab template is unavailable until a corresponding Rapido Cab reference receipt PDF is uploaded and analyzed.',
    travelMode: 'DRIVE',
  },
  rapido_parcel: {
    id: 'rapido_parcel',
    provider: 'Rapido',
    serviceType: 'Rapido Parcel',
    vehicleCategory: 'Bike Parcel',
    supported: false,
    unavailableReason:
      'Rapido Parcel template is unavailable until a corresponding Rapido Parcel reference receipt PDF is uploaded and analyzed.',
    travelMode: 'TWO_WHEELER',
  },
};
