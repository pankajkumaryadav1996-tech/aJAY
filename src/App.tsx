import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Columns2,
  Download,
  FileImage,
  FileText,
  Lock,
  Maximize2,
  Printer,
  RefreshCw,
  RotateCcw,
  Ruler,
  ShieldAlert,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {
  GeneratedRecordSnapshot,
  ReceiptFormData,
  RouteCalculationResult,
  SERVICE_DEFINITIONS,
  ServiceTemplateId,
} from './types/receipt';
import {
  formatINR,
  toPaise,
  validateReceiptForm,
} from './utils/receiptValidation';
import { LocationRouteStudio } from './components/LocationRouteStudio';
import { ReceiptDocumentPreview } from './components/ReceiptDocumentPreview';
import {
  generatePdfBytes,
  generatePngBlob,
  triggerDownload,
} from './utils/documentExport';
import { ReferenceComparisonModal } from './components/ReferenceComparisonModal';

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createInitialFormState(): ReceiptFormData {
  return {
    templateId: 'uber_cab',
    passengerName: 'Ajay',
    passengerNameLocked: true,
    paymentMethod: 'Cash',
    totalAmountStr: '',
    suggestedFareStr: '',
    bookingFeeEnabled: true,
    bookingFeeStr: '',
    waitingFeeEnabled: false,
    waitingFeeStr: '',
    otherChargeEnabled: false,
    otherChargeLabel: '',
    otherChargeStr: '',
    pickup: {
      address: '',
      lat: null,
      lng: null,
      precision: 'manual',
    },
    drop: {
      address: '',
      lat: null,
      lng: null,
      precision: 'manual',
    },
    tripDate: getTodayIsoDate(),
    bookingTime: '',
    pickupTime: '',
    dropTime: '',
    paymentTime: '',
    distanceSource: 'calculated',
    manualDistanceKmStr: '',
    manualDurationMinutesStr: '',
    driverName: '',
    deliveryPartnerName: '',
    vehicleReg: '',
    driverRatingStr: '',
    issuedOnBehalfOf: '',
    mapSource: 'google_maps',
  };
}

interface StudioWorkspaceProps {
  mapsConfigured: boolean;
}

const StudioWorkspace: React.FC<StudioWorkspaceProps> = ({ mapsConfigured }) => {
  const [form, setForm] = useState<ReceiptFormData>(createInitialFormState);
  const [crossesMidnight, setCrossesMidnight] = useState<boolean>(false);
  const [route, setRoute] = useState<RouteCalculationResult | null>(null);
  const [generatedSnapshot, setGeneratedSnapshot] =
    useState<GeneratedRecordSnapshot | null>(null);
  const [generatedSignature, setGeneratedSignature] = useState<string | null>(
    null
  );
  const [attemptSubmit, setAttemptSubmit] = useState<boolean>(false);

  const [previewPage, setPreviewPage] = useState<1 | 2>(1);
  const [zoom, setZoom] = useState<number>(0.75);
  const [showMarginGuides, setShowMarginGuides] = useState<boolean>(false);
  const [fullScreenPreview, setFullScreenPreview] = useState<boolean>(false);
  const [showComparisonModal, setShowComparisonModal] = useState<boolean>(false);

  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);

  const activeService = SERVICE_DEFINITIONS[form.templateId];
  const validation = useMemo(
    () => validateReceiptForm(form, route, crossesMidnight),
    [form, route, crossesMidnight]
  );

  const currentSignature = useMemo(
    () => JSON.stringify({ form, route, crossesMidnight }),
    [form, route, crossesMidnight]
  );

  const isDirty = Boolean(
    generatedSnapshot && generatedSignature !== currentSignature
  );

  // Adjust default preview scale cleanly on narrow mobile viewports
  useEffect(() => {
    const updateScale = () => {
      if (window.innerWidth < 640) {
        setZoom(0.42);
      } else if (window.innerWidth < 1024) {
        setZoom(0.65);
      } else {
        setZoom(0.75);
      }
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  const updateForm = useCallback(
    <K extends keyof ReceiptFormData>(key: K, value: ReceiptFormData[K]) => {
      setForm((prev) => ({ ...prev, [key]: value }));
      setExportError(null);
    },
    []
  );

  const handleSelectService = useCallback(
    (nextId: ServiceTemplateId) => {
      setForm((prev) => {
        const nextIsParcel = nextId === 'uber_parcel';
        const prevIsParcel = prev.templateId === 'uber_parcel';
        let bookingFeeEnabled = prev.bookingFeeEnabled;
        if (nextId === 'uber_cab' && prevIsParcel && !prev.bookingFeeStr) {
          bookingFeeEnabled = true;
        } else if (nextIsParcel && !prevIsParcel && !prev.bookingFeeStr) {
          bookingFeeEnabled = false;
        }
        return {
          ...prev,
          templateId: nextId,
          bookingFeeEnabled,
        };
      });
      setExportError(null);
    },
    []
  );

  const handlePickupChange = useCallback(
    (next: ReceiptFormData['pickup']) => {
      setForm((prev) => {
        const coordsChanged =
          prev.pickup.lat !== next.lat || prev.pickup.lng !== next.lng;
        if (coordsChanged) {
          setRoute(null);
        }
        return { ...prev, pickup: next };
      });
    },
    []
  );

  const handleDropChange = useCallback((next: ReceiptFormData['drop']) => {
    setForm((prev) => {
      const coordsChanged =
        prev.drop.lat !== next.lat || prev.drop.lng !== next.lng;
      if (coordsChanged) {
        setRoute(null);
      }
      return { ...prev, drop: next };
    });
  }, []);

  const handleApplyRouteMetrics = useCallback(
    (calc: RouteCalculationResult) => {
      setForm((prev) => ({
        ...prev,
        distanceSource: 'calculated',
        manualDistanceKmStr: calc.distanceKm.toFixed(2),
        manualDurationMinutesStr: String(calc.durationMinutes),
      }));
    },
    []
  );

  const handleAutoSumTotal = useCallback(() => {
    const sug = toPaise(form.suggestedFareStr) ?? 0;
    const book = form.bookingFeeEnabled ? (toPaise(form.bookingFeeStr) ?? 0) : 0;
    const wait = form.waitingFeeEnabled ? (toPaise(form.waitingFeeStr) ?? 0) : 0;
    const other = form.otherChargeEnabled ? (toPaise(form.otherChargeStr) ?? 0) : 0;
    const total = (sug + book + wait + other) / 100;
    updateForm('totalAmountStr', total > 0 ? total.toFixed(2) : '');
  }, [
    form.bookingFeeEnabled,
    form.bookingFeeStr,
    form.otherChargeEnabled,
    form.otherChargeStr,
    form.suggestedFareStr,
    form.waitingFeeEnabled,
    form.waitingFeeStr,
    updateForm,
  ]);

  const handleGenerateRecord = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setAttemptSubmit(true);
    setExportError(null);

    if (!validation.valid) {
      return;
    }

    let staticMapUrl: string | null = null;
    if (
      form.pickup.lat !== null &&
      form.pickup.lng !== null &&
      form.drop.lat !== null &&
      form.drop.lng !== null
    ) {
      const params = new URLSearchParams({
        pickupLat: String(form.pickup.lat),
        pickupLng: String(form.pickup.lng),
        dropLat: String(form.drop.lat),
        dropLng: String(form.drop.lng),
        width: '350',
        height: '358',
        scale: '2',
      });
      if (route?.encodedPolyline) {
        params.set('encodedPolyline', route.encodedPolyline);
      }
      staticMapUrl = `/api/maps/static-map?${params.toString()}`;
    }

    const snapshot: GeneratedRecordSnapshot = {
      form: structuredClone(form),
      route: route ? structuredClone(route) : null,
      staticMapUrl,
      generatedAt: new Date().toISOString(),
      computedTotal: validation.computedTotal,
      distanceKm: validation.distanceKm,
      durationMinutes: validation.durationMinutes,
    };

    setGeneratedSnapshot(snapshot);
    setGeneratedSignature(currentSignature);
  };

  const handleExportPdf = async () => {
    if (!generatedSnapshot) return;
    setExportBusy('pdf');
    setExportError(null);
    try {
      const bytes = await generatePdfBytes(generatedSnapshot);
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: 'application/pdf',
      });
      const slug = generatedSnapshot.form.templateId.replace('_', '-');
      triggerDownload(
        blob,
        `${slug}-personal-record-${generatedSnapshot.form.tripDate}.pdf`
      );
    } catch (err) {
      setExportError(
        err instanceof Error
          ? `PDF export failed: ${err.message}`
          : 'PDF export failed.'
      );
    } finally {
      setExportBusy(null);
    }
  };

  const handleExportPng = async (mode: 'page1' | 'page2' | 'combined') => {
    if (!generatedSnapshot) return;
    setExportBusy(`png-${mode}`);
    setExportError(null);
    try {
      const blob = await generatePngBlob(generatedSnapshot, mode);
      const slug = generatedSnapshot.form.templateId.replace('_', '-');
      triggerDownload(
        blob,
        `${slug}-personal-record-${generatedSnapshot.form.tripDate}-${mode}.png`
      );
    } catch (err) {
      setExportError(
        err instanceof Error
          ? `PNG export failed: ${err.message}`
          : 'PNG export failed.'
      );
    } finally {
      setExportBusy(null);
    }
  };

  const handlePrintRecord = async () => {
    if (!generatedSnapshot) return;
    setExportBusy('print');
    setExportError(null);
    try {
      const printImgs = Array.from(
        document.querySelectorAll<HTMLImageElement>(
          '.print-only-container img[data-receipt-map-img="true"]'
        )
      );
      await Promise.all(
        printImgs.map((img) => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          return new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(() => {
              reject(new Error('Timed out waiting for route map image to finish loading before print.'));
            }, 15000);
            img.addEventListener(
              'load',
              () => {
                window.clearTimeout(timeout);
                resolve();
              },
              { once: true }
            );
            img.addEventListener(
              'error',
              () => {
                window.clearTimeout(timeout);
                reject(new Error('Route map image failed to load for printing.'));
              },
              { once: true }
            );
          });
        })
      );
      window.print();
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to prepare document for printing.'
      );
    } finally {
      setExportBusy(null);
    }
  };

  const handleResetWorkspace = () => {
    setForm(createInitialFormState());
    setCrossesMidnight(false);
    setRoute(null);
    setGeneratedSnapshot(null);
    setGeneratedSignature(null);
    setAttemptSubmit(false);
    setExportError(null);
  };

  const suggestedPaisePreview = toPaise(form.suggestedFareStr) ?? 0;
  const bookingPaisePreview = form.bookingFeeEnabled
    ? (toPaise(form.bookingFeeStr) ?? 0)
    : 0;
  const waitingPaisePreview = form.waitingFeeEnabled
    ? (toPaise(form.waitingFeeStr) ?? 0)
    : 0;
  const otherPaisePreview = form.otherChargeEnabled
    ? (toPaise(form.otherChargeStr) ?? 0)
    : 0;
  const sumPreviewRupees =
    (suggestedPaisePreview +
      bookingPaisePreview +
      waitingPaisePreview +
      otherPaisePreview) /
    100;

  return (
    <>
      <div className="no-print min-h-screen flex flex-col bg-slate-50 text-slate-900 overflow-x-hidden">
        {/* Top Header */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-md bg-slate-900 text-white flex items-center justify-center font-bold text-sm shrink-0">
              TP
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight truncate">
                Transit &amp; Parcel Receipt Studio
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                Personal Expense Record Studio · Verified Routes &amp; Reconciled Totals · Not Provider-Issued
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetWorkspace}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Form</span>
            </button>

            {generatedSnapshot && (
              <>
                <button
                  type="button"
                  onClick={() => setShowComparisonModal(true)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Compare Reference</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportPdf()}
                  disabled={exportBusy !== null}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportBusy === 'pdf' ? 'Exporting PDF...' : 'Export PDF'}</span>
                </button>
              </>
            )}
          </div>
        </header>

        {/* Main Split Workspace */}
        <main className="flex-1 grid grid-cols-1 lg:grid-cols-[490px_1fr] xl:grid-cols-[540px_1fr] min-h-0">
          {/* LEFT PANEL: Structured Input Form */}
          <form
            onSubmit={handleGenerateRecord}
            noValidate
            className="min-w-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-4 sm:p-6 space-y-6 lg:overflow-y-auto lg:max-h-[calc(100vh-61px)]"
          >
            {/* 1. Service Information */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  1. Service Template
                </h2>
                <span className="text-[11px] text-slate-500">
                  Reference-matched layouts
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(SERVICE_DEFINITIONS) as ServiceTemplateId[]).map(
                  (id) => {
                    const def = SERVICE_DEFINITIONS[id];
                    const selected = form.templateId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleSelectService(id)}
                        data-testid={`service-option-${id}`}
                        className={`p-2.5 rounded-md border text-left transition-colors ${
                          selected
                            ? def.supported
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-amber-600 bg-amber-50 text-amber-950'
                            : def.supported
                              ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                              : 'border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold">
                            {def.serviceType}
                          </span>
                          {!def.supported && (
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                              No Ref
                            </span>
                          )}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            selected && def.supported
                              ? 'text-slate-300'
                              : 'text-slate-500'
                          }`}
                        >
                          {def.vehicleCategory}
                        </div>
                      </button>
                    );
                  }
                )}
              </div>

              {!activeService.supported && (
                <div
                  role="alert"
                  data-testid="service-unavailable-notice"
                  className="p-3 bg-amber-50 border border-amber-300 rounded-md flex items-start gap-2.5 text-xs text-amber-950"
                >
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1.5">
                    <p className="font-semibold">
                      {activeService.serviceType} Template Unavailable
                    </p>
                    <p className="text-amber-900 leading-relaxed">
                      {activeService.unavailableReason}
                    </p>
                    <div className="flex items-center gap-3 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleSelectService('uber_cab')}
                        className="font-semibold underline text-amber-950"
                      >
                        Switch to Uber Cab
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectService('uber_parcel')}
                        className="font-semibold underline text-amber-950"
                      >
                        Switch to Uber Parcel
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <hr className="border-slate-200" />

            {/* 2. Personal Information */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  2. Personal Information
                </h2>
                <button
                  type="button"
                  onClick={() =>
                    updateForm('passengerNameLocked', !form.passengerNameLocked)
                  }
                  aria-label={
                    form.passengerNameLocked
                      ? 'Unlock passenger name'
                      : 'Lock passenger name'
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-950 underline whitespace-nowrap"
                >
                  {form.passengerNameLocked ? (
                    <>
                      <Unlock className="w-3 h-3" />
                      <span>Unlock Name</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>Lock Name</span>
                    </>
                  )}
                </button>
              </div>

              <div>
                <label
                  htmlFor="passenger-name-input"
                  className="block text-xs font-semibold text-slate-800 mb-1"
                >
                  Passenger / Payment Person Name
                </label>
                <input
                  id="passenger-name-input"
                  type="text"
                  value={form.passengerName}
                  readOnly={form.passengerNameLocked}
                  onChange={(e) => updateForm('passengerName', e.target.value)}
                  placeholder="Enter passenger or payment name"
                  className={`w-full px-3 py-2 text-xs border rounded-md ${
                    form.passengerNameLocked
                      ? 'bg-slate-100 text-slate-700 border-slate-200 cursor-not-allowed'
                      : 'bg-white text-slate-900 border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900'
                  }`}
                />
                {attemptSubmit && validation.fieldErrors.passengerName && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {validation.fieldErrors.passengerName}
                  </p>
                )}
              </div>
            </section>

            <hr className="border-slate-200" />

            {/* 3. Pickup & Drop Locations + Interactive Route */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                3. Pickup, Drop &amp; Google Maps Route
              </h2>

              <LocationRouteStudio
                pickup={form.pickup}
                drop={form.drop}
                travelMode={activeService.travelMode}
                route={route}
                mapsConfigured={mapsConfigured}
                onPickupChange={handlePickupChange}
                onDropChange={handleDropChange}
                onRouteCalculated={setRoute}
                onApplyRouteMetrics={handleApplyRouteMetrics}
              />

              {attemptSubmit &&
                (validation.fieldErrors.pickup ||
                  validation.fieldErrors.drop) && (
                  <div className="space-y-1 text-[11px] text-red-600">
                    {validation.fieldErrors.pickup && (
                      <p>{validation.fieldErrors.pickup}</p>
                    )}
                    {validation.fieldErrors.drop && (
                      <p>{validation.fieldErrors.drop}</p>
                    )}
                  </div>
                )}

              <div className="pt-1 flex items-center justify-between text-[11px] text-slate-600">
                <span className="font-semibold text-slate-800">Receipt Map</span>
                <span>Minimalist Vector Map (Reference Style, Map Only)</span>
              </div>
            </section>

            <hr className="border-slate-200" />

            {/* 4. Trip Date, Times & Distance/Duration */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  4. Trip Date, Times &amp; Metrics
                </h2>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={crossesMidnight}
                    onChange={(e) => setCrossesMidnight(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>Trip crosses midnight (+1 day)</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label
                    htmlFor="trip-date-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Trip Date
                  </label>
                  <input
                    id="trip-date-input"
                    type="date"
                    value={form.tripDate}
                    onChange={(e) => updateForm('tripDate', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label
                    htmlFor="booking-time-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Booking Time
                  </label>
                  <input
                    id="booking-time-input"
                    type="time"
                    value={form.bookingTime}
                    onChange={(e) => updateForm('bookingTime', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label
                    htmlFor="pickup-time-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Pickup Time
                  </label>
                  <input
                    id="pickup-time-input"
                    type="time"
                    value={form.pickupTime}
                    onChange={(e) => updateForm('pickupTime', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="drop-time-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Drop Time
                  </label>
                  <input
                    id="drop-time-input"
                    type="time"
                    value={form.dropTime}
                    onChange={(e) => updateForm('dropTime', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label
                    htmlFor="payment-time-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Payment Time
                  </label>
                  <input
                    id="payment-time-input"
                    type="time"
                    value={form.paymentTime}
                    onChange={(e) => updateForm('paymentTime', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {attemptSubmit &&
                (validation.fieldErrors.tripDate ||
                  validation.fieldErrors.bookingTime ||
                  validation.fieldErrors.pickupTime ||
                  validation.fieldErrors.dropTime ||
                  validation.fieldErrors.paymentTime) && (
                  <p className="text-[11px] text-red-600">
                    {validation.fieldErrors.tripDate ||
                      validation.fieldErrors.bookingTime ||
                      validation.fieldErrors.pickupTime ||
                      validation.fieldErrors.dropTime ||
                      validation.fieldErrors.paymentTime}
                  </p>
                )}

              {/* Distance & Duration Source */}
              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Distance &amp; Duration Source
                  </span>
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() => updateForm('distanceSource', 'calculated')}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                        form.distanceSource === 'calculated'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Calculated Route
                    </button>
                    <button
                      type="button"
                      onClick={() => updateForm('distanceSource', 'manual')}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                        form.distanceSource === 'manual'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Manual Recorded
                    </button>
                  </div>
                </div>

                {form.distanceSource === 'calculated' ? (
                  <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center justify-between">
                    {route ? (
                      <>
                        <span className="font-mono tabular-nums">
                          {route.distanceKm.toFixed(2)} km · {route.durationMinutes} min
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Google Routes Estimate
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-500">
                        Calculate a road route above to populate distance and duration.
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="manual-distance-input"
                        className="block text-[11px] font-semibold text-slate-700 mb-1"
                      >
                        Recorded Distance (km)
                      </label>
                      <input
                        id="manual-distance-input"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={form.manualDistanceKmStr}
                        onChange={(e) =>
                          updateForm('manualDistanceKmStr', e.target.value)
                        }
                        placeholder="e.g. 9.67"
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="manual-duration-input"
                        className="block text-[11px] font-semibold text-slate-700 mb-1"
                      >
                        Recorded Duration (min)
                      </label>
                      <input
                        id="manual-duration-input"
                        type="number"
                        step="1"
                        min="1"
                        value={form.manualDurationMinutesStr}
                        onChange={(e) =>
                          updateForm('manualDurationMinutesStr', e.target.value)
                        }
                        placeholder="e.g. 27"
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>
            </section>

            <hr className="border-slate-200" />

            {/* 5. Financial Breakdown & Reconciliation */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  5. Payment &amp; INR Reconciliation
                </h2>
                <span className="text-[11px] font-medium text-slate-600">
                  Method: {form.paymentMethod}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="suggested-fare-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Suggested Fare (₹ INR)
                  </label>
                  <input
                    id="suggested-fare-input"
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.suggestedFareStr}
                    onChange={(e) =>
                      updateForm('suggestedFareStr', e.target.value)
                    }
                    placeholder="0.00"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="total-amount-input"
                      className="text-[11px] font-semibold text-slate-700"
                    >
                      Total Paid Amount (₹ INR)
                    </label>
                    <button
                      type="button"
                      onClick={handleAutoSumTotal}
                      className="text-[11px] font-medium text-slate-800 hover:text-black underline"
                    >
                      Auto-Sum Total
                    </button>
                  </div>
                  <input
                    id="total-amount-input"
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.totalAmountStr}
                    onChange={(e) =>
                      updateForm('totalAmountStr', e.target.value)
                    }
                    placeholder="0.00"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Optional Fees */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.bookingFeeEnabled}
                      onChange={(e) =>
                        updateForm('bookingFeeEnabled', e.target.checked)
                      }
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span>Booking Fee</span>
                  </label>
                  {form.bookingFeeEnabled && (
                    <input
                      id="booking-fee-input"
                      aria-label="Booking Fee Amount"
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.bookingFeeStr}
                      onChange={(e) =>
                        updateForm('bookingFeeStr', e.target.value)
                      }
                      placeholder="0.00"
                      className="w-32 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-right"
                    />
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.waitingFeeEnabled}
                      onChange={(e) =>
                        updateForm('waitingFeeEnabled', e.target.checked)
                      }
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span>Wait Time Fee</span>
                  </label>
                  {form.waitingFeeEnabled && (
                    <input
                      id="waiting-fee-input"
                      aria-label="Wait Time Fee Amount"
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.waitingFeeStr}
                      onChange={(e) =>
                        updateForm('waitingFeeStr', e.target.value)
                      }
                      placeholder="0.00"
                      className="w-32 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-right"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.otherChargeEnabled}
                        onChange={(e) =>
                          updateForm('otherChargeEnabled', e.target.checked)
                        }
                        className="rounded border-slate-300 text-slate-900"
                      />
                      <span>Additional Charge</span>
                    </label>
                    {form.otherChargeEnabled && (
                      <input
                        id="other-charge-input"
                        aria-label="Additional Charge Amount"
                        type="number"
                        step="0.01"
                        min="0"
                        value={form.otherChargeStr}
                        onChange={(e) =>
                          updateForm('otherChargeStr', e.target.value)
                        }
                        placeholder="0.00"
                        className="w-32 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-right"
                      />
                    )}
                  </div>
                  {form.otherChargeEnabled && (
                    <input
                      type="text"
                      aria-label="Additional Charge Label"
                      value={form.otherChargeLabel}
                      onChange={(e) =>
                        updateForm('otherChargeLabel', e.target.value)
                      }
                      placeholder="Charge label (e.g. Toll / Priority Fee)"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  )}
                </div>
              </div>

              {/* Exact Reconciliation Readout */}
              <div
                data-testid="reconciliation-status"
                className={`px-3 py-2 rounded-md border text-xs flex items-center justify-between ${
                  validation.reconciliationDiff === 0 && sumPreviewRupees > 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : validation.fieldErrors.totalAmountStr ||
                        validation.reconciliationDiff !== 0
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <span className="font-mono tabular-nums">
                  Sum: {formatINR(sumPreviewRupees)}
                </span>
                <span className="font-medium">
                  {validation.reconciliationDiff === 0 && sumPreviewRupees > 0
                    ? 'Reconciled (₹0.00 diff)'
                    : validation.reconciliationDiff !== 0
                      ? `Mismatch: ${formatINR(Math.abs(validation.reconciliationDiff))}`
                      : 'Enter positive fare & total'}
                </span>
              </div>
            </section>

            <hr className="border-slate-200" />

            {/* 6. Optional Driver / Partner & Vehicle Information */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  6. Optional Partner &amp; Vehicle Info
                </h2>
                <span className="text-[11px] text-slate-500">
                  Omitted from receipt if blank
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="partner-name-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    {form.templateId === 'uber_parcel'
                      ? 'Delivery Partner Name'
                      : 'Driver Name'}
                  </label>
                  <input
                    id="partner-name-input"
                    type="text"
                    value={
                      form.templateId === 'uber_parcel'
                        ? form.deliveryPartnerName
                        : form.driverName
                    }
                    onChange={(e) =>
                      updateForm(
                        form.templateId === 'uber_parcel'
                          ? 'deliveryPartnerName'
                          : 'driverName',
                        e.target.value
                      )
                    }
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label
                    htmlFor="driver-rating-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Partner Rating (1.00–5.00)
                  </label>
                  <input
                    id="driver-rating-input"
                    type="number"
                    step="0.01"
                    min="1"
                    max="5"
                    value={form.driverRatingStr}
                    onChange={(e) =>
                      updateForm('driverRatingStr', e.target.value)
                    }
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-reg-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Vehicle Registration Plate
                  </label>
                  <input
                    id="vehicle-reg-input"
                    type="text"
                    value={form.vehicleReg}
                    onChange={(e) => updateForm('vehicleReg', e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label
                    htmlFor="issued-behalf-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Issued On Behalf Of
                  </label>
                  <input
                    id="issued-behalf-input"
                    type="text"
                    value={form.issuedOnBehalfOf}
                    onChange={(e) =>
                      updateForm('issuedOnBehalfOf', e.target.value)
                    }
                    placeholder="Defaults to driver / partner name"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </section>

            {/* Validation Summary & Submit */}
            {attemptSubmit && !validation.valid && (
              <div
                role="alert"
                data-testid="form-validation-summary"
                className="p-3 bg-red-50 border border-red-200 rounded-md space-y-1.5 text-xs text-red-900"
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>Resolve the following before generating:</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {validation.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pt-1 sticky bottom-0 bg-white pb-2 border-t border-slate-100">
              <button
                type="submit"
                data-testid="generate-record-btn"
                className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {generatedSnapshot
                    ? isDirty
                      ? 'Regenerate Personal Record'
                      : 'Update Personal Record'
                    : 'Generate Personal Record'}
                </span>
              </button>
            </div>
          </form>

          {/* RIGHT PANEL: Live Document Preview & Export Workspace */}
          <section
            ref={previewContainerRef}
            className="flex flex-col min-w-0 min-h-[600px] bg-slate-100 lg:max-h-[calc(100vh-61px)]"
          >
            {/* Preview Toolbar */}
            <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                  <button
                    type="button"
                    onClick={() => setPreviewPage(1)}
                    className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      previewPage === 1
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Page 1 · Summary
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewPage(2)}
                    className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      previewPage === 2
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Page 2 · Route &amp; Map
                  </button>
                </div>

                <label className="sr-only" htmlFor="preview-zoom-select">
                  Preview zoom
                </label>
                <select
                  id="preview-zoom-select"
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-800"
                >
                  <option value={0.42}>42%</option>
                  <option value={0.55}>55%</option>
                  <option value={0.65}>65%</option>
                  <option value={0.75}>75%</option>
                  <option value={0.9}>90%</option>
                  <option value={1}>100%</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowMarginGuides((g) => !g)}
                  aria-pressed={showMarginGuides}
                  title="Toggle layout margin guides"
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border inline-flex items-center gap-1 whitespace-nowrap ${
                    showMarginGuides
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Ruler className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Guides</span>
                </button>
              </div>

              {generatedSnapshot && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFullScreenPreview(true)}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Full Screen</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleExportPng('page1')}
                    disabled={exportBusy !== null}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <FileImage className="w-3.5 h-3.5" />
                    <span>PNG P1</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleExportPng('page2')}
                    disabled={exportBusy !== null}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <FileImage className="w-3.5 h-3.5" />
                    <span>PNG P2</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleExportPng('combined')}
                    disabled={exportBusy !== null}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <FileImage className="w-3.5 h-3.5" />
                    <span>PNG Both</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handlePrintRecord()}
                    disabled={exportBusy !== null}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{exportBusy === 'print' ? 'Preparing Print...' : 'Print'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Stale Preview / Export Error Alerts */}
            {isDirty && (
              <div
                data-testid="stale-preview-banner"
                className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Inputs have changed since the last generation. Needs regeneration to update preview &amp; exports.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleGenerateRecord()}
                  className="px-2.5 py-1 bg-amber-900 text-white rounded text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Regenerate Now</span>
                </button>
              </div>
            )}

            {exportError && (
              <div
                role="alert"
                className="bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-900 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{exportError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setExportError(null)}
                  className="text-red-700 hover:text-red-950"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Preview Canvas */}
            <div className="flex-1 overflow-auto p-4 sm:p-6 flex justify-center items-start">
              {generatedSnapshot ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>
                        Generated{' '}
                        {new Date(generatedSnapshot.generatedAt).toLocaleTimeString()}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums">
                      US Letter (612 × 792 pt)
                    </span>
                  </div>
                  <ReceiptDocumentPreview
                    snapshot={generatedSnapshot}
                    page={previewPage}
                    scale={zoom}
                    showMarginGuides={showMarginGuides}
                  />
                </div>
              ) : (
                <div className="max-w-md my-auto bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
                  <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
                    <FileText className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">
                    No Personal Record Generated Yet
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Select a supported Uber template, search and confirm genuine Pickup and Drop addresses via Google Maps, calculate the road route, enter reconciled INR fare values, and click{' '}
                    <strong>Generate Personal Record</strong>.
                  </p>
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 space-y-1 text-left">
                    <div>
                      • <strong>Page 1</strong>: Personal-record summary, itemized INR breakdown, cash payment record, and vehicle category.
                    </div>
                    <div>
                      • <strong>Page 2</strong>: Verified pickup/drop timeline, clean reference-styled route map, and optional driver/partner details.
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </main>
      </div>

      {/* Full-Screen Preview Modal */}
      {fullScreenPreview && generatedSnapshot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full-Screen Record Preview"
          className="no-print fixed inset-0 z-50 bg-slate-950/80 flex flex-col"
        >
          <div className="bg-white border-b border-slate-200 px-5 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold text-slate-900">
                Full-Screen Document Preview
              </span>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setPreviewPage(1)}
                  className={`px-3 py-1 text-xs font-medium rounded ${
                    previewPage === 1
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Page 1
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPage(2)}
                  className={`px-3 py-1 text-xs font-medium rounded ${
                    previewPage === 2
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Page 2
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFullScreenPreview(false)}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md text-xs font-medium inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              <span>Close</span>
            </button>
          </div>
          <div className="flex-1 overflow-auto p-6 flex justify-center items-start">
            <ReceiptDocumentPreview
              snapshot={generatedSnapshot}
              page={previewPage}
              scale={1}
              showMarginGuides={showMarginGuides}
            />
          </div>
        </div>
      )}

      {/* Reference Comparison Modal */}
      {showComparisonModal && generatedSnapshot && (
        <ReferenceComparisonModal
          snapshot={generatedSnapshot}
          onClose={() => setShowComparisonModal(false)}
        />
      )}

      {/* Print-Only Two-Page Sequence */}
      {generatedSnapshot && (
        <div className="print-only-container" aria-hidden="true">
          <div className="print-page">
            <ReceiptDocumentPreview
              snapshot={generatedSnapshot}
              page={1}
              scale={1}
            />
          </div>
          <div className="print-page">
            <ReceiptDocumentPreview
              snapshot={generatedSnapshot}
              page={2}
              scale={1}
            />
          </div>
        </div>
      )}
    </>
  );
};

export default function App() {
  const envKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const validEnvKey = envKey && !envKey.startsWith('MY_') ? envKey : '';

  const [browserKey, setBrowserKey] = useState<string>(validEnvKey);
  const [configLoaded, setConfigLoaded] = useState<boolean>(Boolean(validEnvKey));
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(false);

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    if (validEnvKey) return;
    let cancelled = false;
    fetch('/api/maps/config')
      .then((r) => r.json())
      .then((data: { configured?: boolean; browserKey?: string | null }) => {
        if (cancelled) return;
        if (data.browserKey) {
          setBrowserKey(data.browserKey);
        }
        setConfigLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setConfigLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [validEnvKey]);

  return (
    <>
      {quotaExceeded && (
        <div className="no-print bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {!configLoaded ? (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs text-slate-600">
          Initializing Transit &amp; Parcel Receipt Studio...
        </div>
      ) : browserKey ? (
        <APIProvider
          apiKey={browserKey}
          libraries={['places', 'routes']}
          language="en"
          region="IN"
        >
          <StudioWorkspace mapsConfigured={true} />
        </APIProvider>
      ) : (
        <StudioWorkspace mapsConfigured={false} />
      )}
    </>
  );
}
