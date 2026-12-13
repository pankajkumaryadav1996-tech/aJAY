import React, { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import {
  GeneratedRecordSnapshot,
  SERVICE_DEFINITIONS,
} from '../types/receipt';
import {
  CashNoteIcon,
  CompactAcCarIllustration,
  DropMarkerIcon,
  HelpBadgeIcon,
  ParcelBikeIllustration,
  PickupMarkerIcon,
} from './ReceiptVectors';
import {
  formatINR,
  getReceiptNoticeText,
  validateReceiptForm,
} from '../utils/receiptValidation';

interface ReceiptDocumentPreviewProps {
  snapshot: GeneratedRecordSnapshot;
  page: 1 | 2;
  scale?: number;
  showMarginGuides?: boolean;
  onMapImageStatusChange?: (loaded: boolean) => void;
}

export const ReceiptDocumentPreview: React.FC<ReceiptDocumentPreviewProps> = ({
  snapshot,
  page,
  scale = 1,
  showMarginGuides = false,
  onMapImageStatusChange,
}) => {
  const { form, route, staticMapUrl } = snapshot;
  const serviceDef = SERVICE_DEFINITIONS[form.templateId];
  const isParcel = form.templateId === 'uber_parcel';
  const validation = validateReceiptForm(form, route, true);

  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [mapRetryCount, setMapRetryCount] = useState(0);

  const suggestedFare = Number(form.suggestedFareStr || 0);
  const bookingFee = form.bookingFeeEnabled ? Number(form.bookingFeeStr || 0) : 0;
  const waitingFee = form.waitingFeeEnabled ? Number(form.waitingFeeStr || 0) : 0;
  const otherCharge = form.otherChargeEnabled ? Number(form.otherChargeStr || 0) : 0;

  const partnerLabel = isParcel
    ? form.deliveryPartnerName.trim()
    : form.driverName.trim();
  const hasPartnerCard = partnerLabel.length > 0;
  const hasRating = form.driverRatingStr.trim().length > 0;
  const ratingFormatted = hasRating
    ? Number(form.driverRatingStr.trim()).toFixed(2)
    : '';

  const effectiveMapSrc = staticMapUrl
    ? `${staticMapUrl}${staticMapUrl.includes('?') ? '&' : '?'}retry=${mapRetryCount}`
    : null;

  useEffect(() => {
    setMapLoadError(null);
  }, [effectiveMapSrc]);

  return (
    <div
      data-testid="receipt-document-preview"
      style={{
        width: `${816 * scale}px`,
        height: `${1056 * scale}px`,
      }}
      className="relative shrink-0 bg-white shadow-md border border-slate-200 overflow-hidden select-text"
    >
      <div
        style={{
          width: '816px',
          height: '1056px',
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
          fontVariantLigatures: 'none',
        }}
        className="bg-white text-black p-[37px] box-border relative"
      >
        {showMarginGuides && (
          <div className="pointer-events-none absolute inset-[37px] border border-dashed border-blue-400/60 z-20" />
        )}

        {/* Inner 742px canvas with 21px horizontal padding -> 700px content */}
        <div className="w-[742px] h-[982px] px-[21px] box-border flex flex-col">
          {page === 1 ? (
            <>
              {/* Top Wordmark + Right-aligned Date/Time */}
              <div className="flex items-start justify-between pt-[4px] pb-[18px]">
                <div className="text-[29px] font-bold tracking-[-0.03em] text-black leading-none pt-[2px]">
                  {serviceDef.provider}
                </div>
                <div className="text-right text-[14px] leading-[18px] text-[#4B4B4B] tabular-nums">
                  <div>{validation.headerDateLabel}</div>
                  <div>{validation.headerTimeLabel}</div>
                </div>
              </div>

              {/* Greeting */}
              <div className="pt-[16px] pb-[20px]">
                <h1 className="text-[44px] font-bold tracking-[-0.02em] leading-[52px] text-black">
                  {isParcel
                    ? `Here's your summary for your delivery, ${form.passengerName.trim()}`
                    : `Thanks for riding, ${form.passengerName.trim()}`}
                </h1>
                <p className="mt-[10px] text-[18px] font-normal leading-[24px] text-black">
                  {isParcel
                    ? `We hope you enjoyed the experience ${validation.timeOfDayGreeting}.`
                    : `We hope you enjoyed your ride ${validation.timeOfDayGreeting}.`}
                </p>
              </div>

              <div className="w-[700px] h-[1px] bg-[#EDEDED]" />

              {/* Total Row */}
              <div className="flex items-center justify-between py-[24px]">
                <span className="text-[32px] font-bold leading-[38px] text-black">
                  Total
                </span>
                <span className="text-[32px] font-bold leading-[38px] text-black tabular-nums">
                  {formatINR(snapshot.computedTotal)}
                </span>
              </div>

              <div className="w-[700px] h-[1px] bg-[#EDEDED]" />

              {/* Fare Breakdown Sequence (Reference-Specific Order) */}
              <div className="py-[20px] space-y-[18px]">
                {!isParcel ? (
                  <>
                    {/* Uber Cab Order: Optional Booking Fee -> Suggested fare */}
                    {form.bookingFeeEnabled && (
                      <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                        <span className="inline-flex items-center gap-[8px]">
                          <span>Booking Fee</span>
                          <HelpBadgeIcon className="w-[15px] h-[15px]" />
                        </span>
                        <span className="tabular-nums">{formatINR(bookingFee)}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                      <span>Suggested fare</span>
                      <span className="tabular-nums">{formatINR(suggestedFare)}</span>
                    </div>
                    {form.waitingFeeEnabled && (
                      <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                        <span className="inline-flex items-center gap-[8px]">
                          <span>Wait Time</span>
                          <HelpBadgeIcon className="w-[15px] h-[15px]" />
                        </span>
                        <span className="tabular-nums">{formatINR(waitingFee)}</span>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {/* Uber Parcel Order: Suggested fare -> Optional Wait Time */}
                    <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                      <span>Suggested fare</span>
                      <span className="tabular-nums">{formatINR(suggestedFare)}</span>
                    </div>
                    {form.waitingFeeEnabled && (
                      <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                        <span className="inline-flex items-center gap-[8px]">
                          <span>Wait Time</span>
                          <HelpBadgeIcon className="w-[15px] h-[15px]" />
                        </span>
                        <span className="tabular-nums">{formatINR(waitingFee)}</span>
                      </div>
                    )}
                    {form.bookingFeeEnabled && (
                      <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                        <span className="inline-flex items-center gap-[8px]">
                          <span>Booking Fee</span>
                          <HelpBadgeIcon className="w-[15px] h-[15px]" />
                        </span>
                        <span className="tabular-nums">{formatINR(bookingFee)}</span>
                      </div>
                    )}
                  </>
                )}

                {form.otherChargeEnabled && (
                  <div className="flex items-center justify-between text-[16px] font-medium leading-[22px] text-black">
                    <span>{form.otherChargeLabel.trim() || 'Additional Charge'}</span>
                    <span className="tabular-nums">{formatINR(otherCharge)}</span>
                  </div>
                )}
              </div>

              <div className="w-[700px] h-[1px] bg-[#EDEDED]" />

              {/* Payments Section */}
              <div className="pt-[24px] pb-[28px]">
                <h2 className="text-[24px] font-bold leading-[30px] text-black mb-[22px]">
                  Payments
                </h2>
                <div className="flex items-center gap-[18px]">
                  <CashNoteIcon className="w-[32px] h-[24px] shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="text-[16px] font-medium leading-[22px] text-black">
                        {form.paymentMethod}
                      </span>
                      <span className="text-[16px] font-medium leading-[22px] text-black tabular-nums shrink-0">
                        {formatINR(snapshot.computedTotal)}
                      </span>
                    </div>
                    <div className="text-[14px] font-normal leading-[18px] text-[#4B4B4B] mt-[2px] tabular-nums">
                      {validation.paymentTimestampLabel}
                    </div>
                  </div>
                </div>
              </div>

              <div className="w-[700px] h-[1px] bg-[#EDEDED]" />

              {/* Fare & Service Notice */}
              <div className="py-[22px] text-[14px] font-normal leading-[20px] text-black">
                <p className="whitespace-pre-line">{getReceiptNoticeText(form, isParcel)}</p>
              </div>

              <div className="w-[700px] h-[1px] bg-[#EDEDED]" />

              {/* Trip Details Section */}
              <div className="pt-[28px]">
                <h2 className="text-[24px] font-bold leading-[30px] text-black mb-[18px]">
                  Trip details
                </h2>

                <div className="flex items-center gap-0">
                  <div className="w-[72px] h-[72px] flex items-center justify-center shrink-0">
                    {isParcel ? (
                      <ParcelBikeIllustration className="w-[68px] h-[68px]" />
                    ) : (
                      <CompactAcCarIllustration className="w-[68px] h-[68px]" />
                    )}
                  </div>

                  <div className="flex-1 flex items-start justify-between pb-[14px] border-b border-[#EDEDED]">
                    <div>
                      <div className="text-[16px] font-bold leading-[22px] text-black">
                        {serviceDef.vehicleCategory}
                      </div>
                      <div className="text-[14px] font-normal leading-[20px] text-[#5E5E5E] mt-[2px] tabular-nums">
                        {snapshot.distanceKm.toFixed(2)} kilometers,{' '}
                        {snapshot.durationMinutes} minutes
                      </div>
                    </div>

                    {form.vehicleReg.trim() && (
                      <div className="text-right">
                        <div className="text-[16px] font-bold leading-[22px] text-black">
                          License Plate:
                        </div>
                        <div className="text-[14px] font-normal leading-[20px] text-[#5E5E5E] mt-[2px] tabular-nums">
                          {form.vehicleReg.trim().toUpperCase()}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Two-Column Journey + Map Section */}
              <div className="flex items-start justify-between gap-[20px] pt-[8px]">
                {/* Left Column: 330px */}
                <div className="w-[330px] pt-[6px]">
                  {/* Pickup */}
                  <div className="flex items-stretch gap-[18px]">
                    <div className="flex flex-col items-center w-[16px] shrink-0 pt-[3px]">
                      <PickupMarkerIcon size={16} />
                      <div className="w-[2px] flex-1 bg-black mt-[6px] min-h-[60px]" />
                    </div>
                    <div className="pb-[26px]">
                      <div className="text-[16px] font-bold leading-[20px] text-black tabular-nums">
                        {validation.pickupTimestampLabel}
                      </div>
                      <div className="mt-[4px] text-[14px] font-normal leading-[20px] text-[#5E5E5E] break-words">
                        {form.pickup.address}
                      </div>
                      {form.pickup.precision === 'approximate' && (
                        <div className="mt-[4px] text-[11px] text-amber-700">
                          Approximate coordinate match
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Drop */}
                  <div className="flex items-start gap-[18px]">
                    <div className="flex flex-col items-center w-[16px] shrink-0 pt-[3px]">
                      <DropMarkerIcon size={16} />
                    </div>
                    <div>
                      <div className="text-[16px] font-bold leading-[20px] text-black tabular-nums">
                        {validation.dropTimestampLabel}
                      </div>
                      <div className="mt-[4px] text-[14px] font-normal leading-[20px] text-[#5E5E5E] break-words">
                        {form.drop.address}
                      </div>
                      {form.drop.precision === 'approximate' && (
                        <div className="mt-[4px] text-[11px] text-amber-700">
                          Approximate coordinate match
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: Real Google Maps Route Container 350x358px, 12px radius */}
                <div className="w-[350px] shrink-0">
                  <div className="w-[350px] h-[358px] rounded-[12px] overflow-hidden border border-[#EAEAEA] bg-[#EDF1F6] relative flex items-center justify-center">
                    {effectiveMapSrc && !mapLoadError ? (
                      <img
                        src={effectiveMapSrc}
                        alt="Calculated road route map between pickup and drop locations"
                        data-receipt-map-img="true"
                        className="w-full h-full object-cover"
                        onLoad={() => {
                          setMapLoadError(null);
                          onMapImageStatusChange?.(true);
                        }}
                        onError={() => {
                          setMapLoadError(
                            'Route map image could not be loaded. Retry or check connection.'
                          );
                          onMapImageStatusChange?.(false);
                        }}
                      />
                    ) : (
                      <div className="p-5 text-center space-y-2.5">
                        <AlertCircle className="w-6 h-6 text-amber-700 mx-auto" />
                        <p className="text-xs font-semibold text-slate-900">
                          {mapLoadError || 'Route map image unavailable'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setMapLoadError(null);
                            setMapRetryCount((c) => c + 1);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-300 text-slate-800 text-[11px] font-medium rounded"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry Map</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Driver / Delivery Partner Card (ONLY rendered if supplied) */}
              {hasPartnerCard && (
                <div className="mt-[22px] w-[700px] min-h-[54px] px-[18px] py-[14px] rounded-[15px] border border-[#EAEAEA] flex items-center justify-between box-border">
                  <span className="text-[16px] font-medium leading-[22px] text-black">
                    {isParcel
                      ? `Delivered by ${partnerLabel}`
                      : `You rode with ${partnerLabel}`}
                  </span>
                  {hasRating && (
                    <span className="text-[16px] font-medium leading-[22px] text-black tabular-nums inline-flex items-center gap-1.5">
                      <span>{ratingFormatted}</span>
                      <span aria-hidden="true">★</span>
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
