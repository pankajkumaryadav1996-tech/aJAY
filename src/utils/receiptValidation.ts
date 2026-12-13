import {
  ReceiptFormData,
  RouteCalculationResult,
  SERVICE_DEFINITIONS,
} from '../types/receipt';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  fieldErrors: Record<string, string>;
  computedTotal: number;
  enteredTotal: number;
  reconciliationDiff: number;
  distanceKm: number;
  durationMinutes: number;
  pickupTimestampLabel: string;
  dropTimestampLabel: string;
  paymentTimestampLabel: string;
  headerDateLabel: string;
  headerTimeLabel: string;
  timeOfDayGreeting: string;
  crossesMidnightDetected: boolean;
}

export function normalizeAsciiDigits(value: string): string {
  return value.replace(/[०-९]/g, (ch) =>
    String(ch.charCodeAt(0) - 0x0966)
  );
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₹${safe.toFixed(2)}`;
}

export function toPaise(valStr: string): number | null {
  const trimmed = normalizeAsciiDigits(valStr).trim();
  if (!trimmed) return 0;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function formatTime12h(hhmm: string): string {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return hhmm;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatHeaderDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatCompactDate(isoDate: string, dayOffset = 0): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + dayOffset);
  const month = dt.getMonth() + 1;
  const day = dt.getDate();
  const yr = String(dt.getFullYear()).slice(-2);
  return `${month}/${day}/${yr}`;
}

export function getGreetingPeriod(hhmm: string): string {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return 'today';
  const h = Math.floor(mins / 60);
  if (h >= 5 && h < 12) return 'this morning';
  if (h >= 12 && h < 17) return 'this afternoon';
  if (h >= 17 && h < 21) return 'this evening';
  return 'tonight';
}

export function getReceiptNoticeText(
  form: ReceiptFormData,
  isParcel: boolean
): string {
  const partnerName = isParcel
    ? form.deliveryPartnerName.trim()
    : form.driverName.trim();
  const issuedEntity = (form.issuedOnBehalfOf.trim() || partnerName).toUpperCase();

  const lead =
    'This receipt reflects the Suggested Fare (excluding GST) and is not a tax invoice, but can be used for official reimbursement purposes. No GST is being recovered by Uber from the riders on this Trip.';

  if (isParcel) {
    return issuedEntity
      ? `${lead}\nUber does not provide logistics or delivery services and is not a transportation carrier. Issued on behalf of ${issuedEntity}`
      : `${lead}\nUber does not provide logistics or delivery services and is not a transportation carrier.`;
  }

  return issuedEntity
    ? `${lead}\nUber does not provide transportation services; Issued on behalf of ${issuedEntity}`
    : `${lead}\nUber does not provide transportation services.`;
}

export function validateReceiptForm(
  form: ReceiptFormData,
  route: RouteCalculationResult | null,
  crossesMidnight: boolean
): ValidationResult {
  const errors: string[] = [];
  const fieldErrors: Record<string, string> = {};

  const serviceDef = SERVICE_DEFINITIONS[form.templateId];
  if (!serviceDef.supported) {
    const msg =
      serviceDef.unavailableReason ||
      `${serviceDef.serviceType} is unavailable until a reference receipt is supplied.`;
    errors.push(msg);
    fieldErrors.templateId = msg;
  }

  if (!form.passengerName.trim()) {
    const msg = 'Passenger / payment person name is required.';
    errors.push(msg);
    fieldErrors.passengerName = msg;
  }

  // Locations
  if (!form.pickup.address.trim() || form.pickup.lat === null || form.pickup.lng === null) {
    const msg = 'Confirmed pickup address with valid coordinates is required.';
    errors.push(msg);
    fieldErrors.pickup = msg;
  }
  if (!form.drop.address.trim() || form.drop.lat === null || form.drop.lng === null) {
    const msg = 'Confirmed drop address with valid coordinates is required.';
    errors.push(msg);
    fieldErrors.drop = msg;
  }

  // Date & Times
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.tripDate)) {
    const msg = 'Valid trip date is required.';
    errors.push(msg);
    fieldErrors.tripDate = msg;
  }

  const bookingMin = parseTimeToMinutes(form.bookingTime);
  const pickupMin = parseTimeToMinutes(form.pickupTime);
  const dropMin = parseTimeToMinutes(form.dropTime);
  const paymentMin = parseTimeToMinutes(form.paymentTime);

  if (bookingMin === null) {
    errors.push('Valid booking time is required.');
    fieldErrors.bookingTime = 'Invalid time.';
  }
  if (pickupMin === null) {
    errors.push('Valid pickup time is required.');
    fieldErrors.pickupTime = 'Invalid time.';
  }
  if (dropMin === null) {
    errors.push('Valid drop time is required.');
    fieldErrors.dropTime = 'Invalid time.';
  }
  if (paymentMin === null) {
    errors.push('Valid payment time is required.');
    fieldErrors.paymentTime = 'Invalid time.';
  }

  let pickupDayOffset = 0;
  let dropDayOffset = 0;
  let paymentDayOffset = 0;
  let crossesMidnightDetected = false;

  if (
    bookingMin !== null &&
    pickupMin !== null &&
    dropMin !== null &&
    paymentMin !== null
  ) {
    if (!crossesMidnight) {
      if (pickupMin < bookingMin) {
        const msg =
          'Pickup time cannot be earlier than booking time unless "Trip crosses midnight" is enabled.';
        errors.push(msg);
        fieldErrors.pickupTime = msg;
      }
      if (dropMin < pickupMin) {
        const msg =
          'Drop time cannot be earlier than pickup time unless "Trip crosses midnight" is enabled.';
        errors.push(msg);
        fieldErrors.dropTime = msg;
      }
      if (paymentMin < dropMin) {
        const msg =
          'Payment time cannot be earlier than drop time unless "Trip crosses midnight" is enabled.';
        errors.push(msg);
        fieldErrors.paymentTime = msg;
      }
    } else {
      // Sequential midnight-crossing timeline
      let prev = bookingMin;
      let dayOffset = 0;

      if (pickupMin < prev) {
        dayOffset += 1;
      }
      pickupDayOffset = dayOffset;
      prev = pickupMin;

      if (dropMin < prev) {
        dayOffset += 1;
      }
      dropDayOffset = dayOffset;
      prev = dropMin;

      if (paymentMin < prev) {
        dayOffset += 1;
      }
      paymentDayOffset = dayOffset;

      if (dayOffset > 1) {
        const msg =
          'Overnight trip times wrap across more than one midnight. Check booking, pickup, drop, and payment order.';
        errors.push(msg);
        fieldErrors.dropTime = msg;
      } else if (dayOffset === 0) {
        // Still fine, user enabled toggle even if same day
        crossesMidnightDetected = false;
      } else {
        crossesMidnightDetected = true;
      }

      const totalMinutes = paymentDayOffset * 1440 + paymentMin - bookingMin;
      if (totalMinutes < 0 || totalMinutes > 1440) {
        const msg = 'Total elapsed journey and payment span must be within 24 hours.';
        errors.push(msg);
        fieldErrors.paymentTime = msg;
      }
    }
  }

  // Distance & Duration
  let distanceKm = 0;
  let durationMinutes = 0;
  if (form.distanceSource === 'calculated') {
    if (!route) {
      const msg =
        'Calculate a real route first, or switch to manual recorded distance & duration.';
      errors.push(msg);
      fieldErrors.distance = msg;
    } else {
      distanceKm = route.distanceKm;
      durationMinutes = route.durationMinutes;
    }
  } else {
    const d = Number(form.manualDistanceKmStr);
    const t = Number(form.manualDurationMinutesStr);
    if (!Number.isFinite(d) || d <= 0) {
      const msg = 'Manual recorded distance must be greater than 0 km.';
      errors.push(msg);
      fieldErrors.manualDistanceKmStr = msg;
    } else {
      distanceKm = Number(d.toFixed(2));
    }
    if (!Number.isFinite(t) || t <= 0) {
      const msg = 'Manual recorded duration must be greater than 0 minutes.';
      errors.push(msg);
      fieldErrors.manualDurationMinutesStr = msg;
    } else {
      durationMinutes = Math.round(t);
    }
  }

  // Financials (exact paise integer arithmetic)
  const suggestedPaise = toPaise(form.suggestedFareStr);
  const totalPaise = toPaise(form.totalAmountStr);
  const bookingFeePaise =
    form.bookingFeeEnabled ? toPaise(form.bookingFeeStr) : 0;
  const waitingFeePaise =
    form.waitingFeeEnabled ? toPaise(form.waitingFeeStr) : 0;
  const otherChargePaise =
    form.otherChargeEnabled ? toPaise(form.otherChargeStr) : 0;

  if (suggestedPaise === null || suggestedPaise <= 0) {
    const msg = 'Suggested fare must be a positive INR amount.';
    errors.push(msg);
    fieldErrors.suggestedFareStr = msg;
  }
  if (totalPaise === null || totalPaise <= 0) {
    const msg = 'Total amount must be a positive INR amount.';
    errors.push(msg);
    fieldErrors.totalAmountStr = msg;
  }
  if (form.bookingFeeEnabled && bookingFeePaise === null) {
    const msg = 'Booking fee must be a valid non-negative amount.';
    errors.push(msg);
    fieldErrors.bookingFeeStr = msg;
  }
  if (form.waitingFeeEnabled && waitingFeePaise === null) {
    const msg = 'Waiting fee must be a valid non-negative amount.';
    errors.push(msg);
    fieldErrors.waitingFeeStr = msg;
  }
  if (form.otherChargeEnabled) {
    if (otherChargePaise === null) {
      const msg = 'Additional charge must be a valid non-negative amount.';
      errors.push(msg);
      fieldErrors.otherChargeStr = msg;
    }
    if (!form.otherChargeLabel.trim()) {
      const msg = 'Additional charge label is required when enabled.';
      errors.push(msg);
      fieldErrors.otherChargeLabel = msg;
    }
  }

  const sumPaise =
    (suggestedPaise ?? 0) +
    (bookingFeePaise ?? 0) +
    (waitingFeePaise ?? 0) +
    (otherChargePaise ?? 0);
  const enteredPaise = totalPaise ?? 0;
  const diffPaise = enteredPaise - sumPaise;

  if (
    suggestedPaise !== null &&
    totalPaise !== null &&
    bookingFeePaise !== null &&
    waitingFeePaise !== null &&
    otherChargePaise !== null &&
    diffPaise !== 0
  ) {
    const msg = `Total amount (${formatINR(enteredPaise / 100)}) does not reconcile with fare components sum (${formatINR(sumPaise / 100)}). Difference: ${formatINR(Math.abs(diffPaise) / 100)}.`;
    errors.push(msg);
    fieldErrors.totalAmountStr = msg;
  }

  // Optional driver rating validation
  if (form.driverRatingStr.trim()) {
    const r = Number(form.driverRatingStr.trim());
    if (!Number.isFinite(r) || r < 1 || r > 5) {
      const msg = 'Driver/partner rating must be between 1.00 and 5.00.';
      errors.push(msg);
      fieldErrors.driverRatingStr = msg;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    fieldErrors,
    computedTotal: sumPaise / 100,
    enteredTotal: enteredPaise / 100,
    reconciliationDiff: diffPaise / 100,
    distanceKm,
    durationMinutes,
    pickupTimestampLabel:
      pickupDayOffset > 0
        ? `${formatTime12h(form.pickupTime)} (+1d)`
        : formatTime12h(form.pickupTime),
    dropTimestampLabel:
      dropDayOffset > 0
        ? `${formatTime12h(form.dropTime)} (+1d)`
        : formatTime12h(form.dropTime),
    paymentTimestampLabel: `${formatCompactDate(form.tripDate, paymentDayOffset)} ${formatTime12h(form.paymentTime)}`,
    headerDateLabel: formatHeaderDate(form.tripDate),
    headerTimeLabel: formatTime12h(form.bookingTime),
    timeOfDayGreeting: getGreetingPeriod(form.bookingTime),
    crossesMidnightDetected,
  };
}
