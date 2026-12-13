import { PDFDocument, rgb, PDFFont, PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  GeneratedRecordSnapshot,
  SERVICE_DEFINITIONS,
} from '../types/receipt';
import {
  formatINR,
  getReceiptNoticeText,
  validateReceiptForm,
} from './receiptValidation';

const PAGE_W_PT = 612;
const PAGE_H_PT = 792;
const MARGIN_PT = 27.75; // 37px * 0.75
const SCALE = 0.75; // 742px inner layout * 0.75 = 556.5pt; 27.75 + 556.5 + 27.75 = 612pt

function lx(px: number): number {
  return MARGIN_PT + px * SCALE;
}

function ly(pxFromTop: number): number {
  return PAGE_H_PT - MARGIN_PT - pxFromTop * SCALE;
}

function wrapLines(
  text: string,
  font: PDFFont,
  sizePt: number,
  maxWidthPt: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, sizePt) <= maxWidthPt) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Handle single very long token (e.g., long URL/PlusCode)
        if (font.widthOfTextAtSize(word, sizePt) > maxWidthPt) {
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, sizePt) <= maxWidthPt) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRightAligned(
  page: PDFPage,
  text: string,
  rightLayoutX: number,
  topLayoutY: number,
  font: PDFFont,
  sizePx: number,
  color = rgb(0, 0, 0)
) {
  const sizePt = sizePx * SCALE;
  const widthPt = font.widthOfTextAtSize(text, sizePt);
  page.drawText(text, {
    x: lx(rightLayoutX) - widthPt,
    y: ly(topLayoutY),
    size: sizePt,
    font,
    color,
  });
}

async function fetchImageBytes(
  url: string
): Promise<{ bytes: Uint8Array; type: 'png' | 'jpg' }> {
  const resp = await fetch(url);
  if (!resp.ok) {
    let serverMsg = '';
    try {
      const json = (await resp.json()) as { error?: string };
      serverMsg = json.error || '';
    } catch {
      serverMsg = '';
    }
    throw new Error(
      serverMsg || `Route map image failed to load (HTTP ${resp.status}).`
    );
  }
  const contentType = resp.headers.get('content-type') || '';
  const buf = new Uint8Array(await resp.arrayBuffer());
  const isJpg =
    contentType.includes('jpeg') ||
    contentType.includes('jpg') ||
    (buf[0] === 0xff && buf[1] === 0xd8);
  return { bytes: buf, type: isJpg ? 'jpg' : 'png' };
}

async function fetchImageElement(url: string): Promise<HTMLImageElement> {
  const { bytes, type } = await fetchImageBytes(url);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: type === 'jpg' ? 'image/jpeg' : 'image/png',
  });
  const objUrl = URL.createObjectURL(blob);
  try {
    return await loadImageElement(objUrl);
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

function getVehicleSvgString(isParcel: boolean): string {
  if (isParcel) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 80 80" fill="none">
      <ellipse cx="40" cy="60" rx="27" ry="4" fill="#E5E7EB" />
      <rect x="46" y="29" width="16" height="13" rx="2" fill="#D97706" stroke="#1F2937" stroke-width="1.6" />
      <line x1="46" y1="34" x2="62" y2="34" stroke="#92400E" stroke-width="1.2" />
      <path d="M22 49L27 32H33L31 44H49L56 49" stroke="#1F2937" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M24 34C21.5 39 20 44 21 49H28L30 34H24Z" fill="#F3F4F6" stroke="#1F2937" stroke-width="1.6" stroke-linejoin="round" />
      <path d="M35 41H48L46 45H35V41Z" fill="#374151" />
      <path d="M26 32L23 28H29" stroke="#1F2937" stroke-width="2" stroke-linecap="round" />
      <circle cx="22.5" cy="53" r="6.5" fill="#1F2937" />
      <circle cx="22.5" cy="53" r="3" fill="#E5E7EB" />
      <circle cx="56" cy="53" r="6.5" fill="#1F2937" />
      <circle cx="56" cy="53" r="3" fill="#E5E7EB" />
    </svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 80 80" fill="none">
    <ellipse cx="40" cy="59" rx="28" ry="4.5" fill="#E5E7EB" />
    <g stroke="#111827" stroke-width="1.8" stroke-linecap="round">
      <line x1="65" y1="12" x2="65" y2="24" />
      <line x1="59.8" y1="15" x2="70.2" y2="21" />
      <line x1="70.2" y1="15" x2="59.8" y2="21" />
    </g>
    <path d="M14 47.5C14 44.5 15.8 41.5 19.5 40.2L26 31.8C27.8 29.4 30.8 28 34 28H48.5C52 28 55 29.8 57.2 32.8L62.5 39.8C65.5 40.8 67 43.2 67 46.5V52.5C67 54 65.8 55 64.2 55H16.8C15.2 55 14 54 14 52.5V47.5Z" fill="#F3F4F6" stroke="#1F2937" stroke-width="1.7" />
    <path d="M27.5 39.5L31.5 32.5H46.5L52 39.5H27.5Z" fill="#374151" stroke="#1F2937" stroke-width="1.2" stroke-linejoin="round" />
    <line x1="39.5" y1="32.5" x2="39.5" y2="39.5" stroke="#D1D5DB" stroke-width="1.3" />
    <path d="M14.8 44.5H19.5L18.5 47.5H14.5V44.5Z" fill="#FDE68A" stroke="#1F2937" stroke-width="1" />
    <circle cx="24.5" cy="54.5" r="6" fill="#1F2937" />
    <circle cx="24.5" cy="54.5" r="2.7" fill="#D1D5DB" />
    <circle cx="55.5" cy="54.5" r="6" fill="#1F2937" />
    <circle cx="55.5" cy="54.5" r="2.7" fill="#D1D5DB" />
  </svg>`;
}

function getCashSvgString(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72" viewBox="0 0 36 26" fill="none">
    <rect x="1" y="1" width="34" height="24" rx="2.5" fill="#BFE8B6" stroke="#85C77A" stroke-width="1.2" />
    <rect x="4" y="4" width="28" height="18" rx="1.5" stroke="#539E48" stroke-width="1.2" fill="#DDF3D7" />
    <circle cx="18" cy="13" r="4.5" stroke="#448F3A" stroke-width="1.4" fill="#BFE8B6" />
    <circle cx="7.5" cy="13" r="1.2" fill="#539E48" />
    <circle cx="28.5" cy="13" r="1.2" fill="#539E48" />
  </svg>`;
}

function getHelpBadgeSvgString(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="45" height="45" viewBox="0 0 16 16" fill="none">
    <circle cx="8" cy="8" r="7.5" fill="#6B6B6B" />
    <path d="M6.25 6.1C6.25 5.13 7.03 4.45 8.05 4.45C9.04 4.45 9.75 5.08 9.75 5.97C9.75 6.66 9.37 7.12 8.71 7.52C8.16 7.86 7.95 8.15 7.95 8.7V9.1" stroke="#FFFFFF" stroke-width="1.45" stroke-linecap="round" />
    <circle cx="8" cy="11.35" r="0.85" fill="#FFFFFF" />
  </svg>`;
}

async function svgToImageElement(svg: string): Promise<HTMLImageElement> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    return await loadImageElement(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function svgToPngBytes(
  svg: string,
  width: number,
  height: number
): Promise<Uint8Array> {
  const img = await svgToImageElement(svg);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('SVG rasterization failed.'))),
      'image/png'
    )
  );
  return new Uint8Array(await blob.arrayBuffer());
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src.slice(0, 80)}`));
    img.src = src;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export async function generatePdfBytes(
  snapshot: GeneratedRecordSnapshot
): Promise<Uint8Array> {
  const { form, route, staticMapUrl } = snapshot;
  const serviceDef = SERVICE_DEFINITIONS[form.templateId];
  const isParcel = form.templateId === 'uber_parcel';
  const validation = validateReceiptForm(form, route, true);

  const [regBytes, medBytes, boldBytes, vehiclePngBytes, cashPngBytes, helpBadgePngBytes] =
    await Promise.all([
      fetch('/fonts/PlusJakartaSans-Regular.ttf').then((r) => r.arrayBuffer()),
      fetch('/fonts/PlusJakartaSans-Medium.ttf').then((r) => r.arrayBuffer()),
      fetch('/fonts/PlusJakartaSans-Bold.ttf').then((r) => r.arrayBuffer()),
      svgToPngBytes(getVehicleSvgString(isParcel), 144, 144),
      svgToPngBytes(getCashSvgString(), 96, 72),
      svgToPngBytes(getHelpBadgeSvgString(), 45, 45),
    ]);

  if (!staticMapUrl) {
    throw new Error('Pickup and drop coordinates are required to generate the route map snapshot.');
  }
  const mapImgData = await fetchImageBytes(staticMapUrl);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle(`${serviceDef.serviceType} Personal Expense Record`);
  pdfDoc.setSubject('Personal Transit & Parcel Expense Record');
  pdfDoc.setCreator('Transit & Parcel Receipt Studio');

  const fontRegular = await pdfDoc.embedFont(regBytes, { features: { liga: false } });
  const fontMedium = await pdfDoc.embedFont(medBytes, { features: { liga: false } });
  const fontBold = await pdfDoc.embedFont(boldBytes, { features: { liga: false } });

  const vehicleImage = await pdfDoc.embedPng(vehiclePngBytes);
  const cashImage = await pdfDoc.embedPng(cashPngBytes);
  const helpBadgeImage = await pdfDoc.embedPng(helpBadgePngBytes);
  const mapImage =
    mapImgData.type === 'jpg'
      ? await pdfDoc.embedJpg(mapImgData.bytes)
      : await pdfDoc.embedPng(mapImgData.bytes);

  const black = rgb(0, 0, 0);
  const mutedDark = rgb(0.294, 0.294, 0.294); // #4B4B4B
  const mutedMid = rgb(0.369, 0.369, 0.369); // #5E5E5E
  const dividerColor = rgb(0.929, 0.929, 0.929); // #EDEDED

  // ==================== PAGE 1 ====================
  const page1 = pdfDoc.addPage([PAGE_W_PT, PAGE_H_PT]);

  // Top Header (clean provider wordmark matching reference)
  page1.drawText(serviceDef.provider, {
    x: lx(21),
    y: ly(28),
    size: 29 * SCALE,
    font: fontBold,
    color: black,
  });

  drawRightAligned(
    page1,
    validation.headerDateLabel,
    721,
    14,
    fontRegular,
    14,
    mutedDark
  );
  drawRightAligned(
    page1,
    validation.headerTimeLabel,
    721,
    31,
    fontRegular,
    14,
    mutedDark
  );

  // Greeting
  const greetingText = isParcel
    ? `Here's your summary for your delivery, ${form.passengerName.trim()}`
    : `Thanks for riding, ${form.passengerName.trim()}`;
  const greetingLines = wrapLines(greetingText, fontBold, 44 * SCALE, 700 * SCALE);
  let cursorY = 104;
  for (const line of greetingLines) {
    page1.drawText(line, {
      x: lx(21),
      y: ly(cursorY),
      size: 44 * SCALE,
      font: fontBold,
      color: black,
    });
    cursorY += 52;
  }

  const subtitleText = isParcel
    ? `We hope you enjoyed the experience ${validation.timeOfDayGreeting}.`
    : `We hope you enjoyed your ride ${validation.timeOfDayGreeting}.`;
  page1.drawText(subtitleText, {
    x: lx(21),
    y: ly(cursorY - 12),
    size: 18 * SCALE,
    font: fontRegular,
    color: black,
  });
  cursorY += 16;

  // Divider 1
  page1.drawRectangle({
    x: lx(21),
    y: ly(cursorY),
    width: 700 * SCALE,
    height: 1 * SCALE,
    color: dividerColor,
  });
  cursorY += 52;

  // Total Row
  page1.drawText('Total', {
    x: lx(21),
    y: ly(cursorY),
    size: 32 * SCALE,
    font: fontBold,
    color: black,
  });
  drawRightAligned(
    page1,
    formatINR(snapshot.computedTotal),
    721,
    cursorY,
    fontBold,
    32,
    black
  );
  cursorY += 26;

  // Divider 2
  page1.drawRectangle({
    x: lx(21),
    y: ly(cursorY),
    width: 700 * SCALE,
    height: 1 * SCALE,
    color: dividerColor,
  });
  cursorY += 38;

  // Fare Breakdown
  const suggestedFare = Number(form.suggestedFareStr || 0);
  const bookingFee = form.bookingFeeEnabled ? Number(form.bookingFeeStr || 0) : 0;
  const waitingFee = form.waitingFeeEnabled ? Number(form.waitingFeeStr || 0) : 0;
  const otherCharge = form.otherChargeEnabled ? Number(form.otherChargeStr || 0) : 0;

  const fareRows: Array<{ label: string; amount: number; showHelp?: boolean }> = [];
  if (!isParcel) {
    if (form.bookingFeeEnabled) {
      fareRows.push({ label: 'Booking Fee', amount: bookingFee, showHelp: true });
    }
    fareRows.push({ label: 'Suggested fare', amount: suggestedFare });
    if (form.waitingFeeEnabled) {
      fareRows.push({ label: 'Wait Time', amount: waitingFee, showHelp: true });
    }
  } else {
    fareRows.push({ label: 'Suggested fare', amount: suggestedFare });
    if (form.waitingFeeEnabled) {
      fareRows.push({ label: 'Wait Time', amount: waitingFee, showHelp: true });
    }
    if (form.bookingFeeEnabled) {
      fareRows.push({ label: 'Booking Fee', amount: bookingFee, showHelp: true });
    }
  }
  if (form.otherChargeEnabled) {
    fareRows.push({
      label: form.otherChargeLabel.trim() || 'Additional Charge',
      amount: otherCharge,
    });
  }

  for (const row of fareRows) {
    page1.drawText(row.label, {
      x: lx(21),
      y: ly(cursorY),
      size: 16 * SCALE,
      font: fontMedium,
      color: black,
    });
    if (row.showHelp) {
      const labelW = fontMedium.widthOfTextAtSize(row.label, 16 * SCALE);
      page1.drawImage(helpBadgeImage, {
        x: lx(21) + labelW + 8 * SCALE,
        y: ly(cursorY + 2),
        width: 15 * SCALE,
        height: 15 * SCALE,
      });
    }
    drawRightAligned(
      page1,
      formatINR(row.amount),
      721,
      cursorY,
      fontMedium,
      16,
      black
    );
    cursorY += 42;
  }

  // Divider 3
  page1.drawRectangle({
    x: lx(21),
    y: ly(cursorY - 10),
    width: 700 * SCALE,
    height: 1 * SCALE,
    color: dividerColor,
  });
  cursorY += 34;

  // Payments Section
  page1.drawText('Payments', {
    x: lx(21),
    y: ly(cursorY),
    size: 24 * SCALE,
    font: fontBold,
    color: black,
  });
  cursorY += 44;

  page1.drawImage(cashImage, {
    x: lx(21),
    y: ly(cursorY + 14),
    width: 32 * SCALE,
    height: 24 * SCALE,
  });
  page1.drawText(form.paymentMethod, {
    x: lx(71),
    y: ly(cursorY - 2),
    size: 16 * SCALE,
    font: fontMedium,
    color: black,
  });
  drawRightAligned(
    page1,
    formatINR(snapshot.computedTotal),
    721,
    cursorY - 2,
    fontMedium,
    16,
    black
  );
  page1.drawText(validation.paymentTimestampLabel, {
    x: lx(71),
    y: ly(cursorY + 18),
    size: 14 * SCALE,
    font: fontRegular,
    color: mutedDark,
  });
  cursorY += 46;

  // Divider 4
  page1.drawRectangle({
    x: lx(21),
    y: ly(cursorY),
    width: 700 * SCALE,
    height: 1 * SCALE,
    color: dividerColor,
  });
  cursorY += 28;

  // Fare & Service Notice
  const disclaimerText = getReceiptNoticeText(form, isParcel);
  const disclaimerLines = wrapLines(
    disclaimerText,
    fontRegular,
    14 * SCALE,
    700 * SCALE
  );
  for (const dLine of disclaimerLines) {
    page1.drawText(dLine, {
      x: lx(21),
      y: ly(cursorY),
      size: 14 * SCALE,
      font: fontRegular,
      color: black,
    });
    cursorY += 20;
  }

  // Divider 5
  page1.drawRectangle({
    x: lx(21),
    y: ly(cursorY + 4),
    width: 700 * SCALE,
    height: 1 * SCALE,
    color: dividerColor,
  });
  cursorY += 46;

  // Trip Details Section
  page1.drawText('Trip details', {
    x: lx(21),
    y: ly(cursorY),
    size: 24 * SCALE,
    font: fontBold,
    color: black,
  });
  cursorY += 22;

  page1.drawImage(vehicleImage, {
    x: lx(21),
    y: ly(cursorY + 56),
    width: 68 * SCALE,
    height: 68 * SCALE,
  });

  page1.drawText(serviceDef.vehicleCategory, {
    x: lx(96),
    y: ly(cursorY + 18),
    size: 16 * SCALE,
    font: fontBold,
    color: black,
  });
  page1.drawText(
    `${snapshot.distanceKm.toFixed(2)} kilometers, ${snapshot.durationMinutes} minutes`,
    {
      x: lx(96),
      y: ly(cursorY + 38),
      size: 14 * SCALE,
      font: fontRegular,
      color: mutedMid,
    }
  );

  if (form.vehicleReg.trim()) {
    drawRightAligned(
      page1,
      'License Plate:',
      721,
      cursorY + 18,
      fontBold,
      16,
      black
    );
    drawRightAligned(
      page1,
      form.vehicleReg.trim().toUpperCase(),
      721,
      cursorY + 38,
      fontRegular,
      14,
      mutedMid
    );
  }

  page1.drawRectangle({
    x: lx(96),
    y: ly(cursorY + 60),
    width: 625 * SCALE,
    height: 1 * SCALE,
    color: dividerColor,
  });

  // ==================== PAGE 2 ====================
  const page2 = pdfDoc.addPage([PAGE_W_PT, PAGE_H_PT]);

  // Left Column: Pickup & Drop (starts directly at top matching reference Page 2)
  const pickupCircleCenterY = 26;
  page2.drawCircle({
    x: lx(45),
    y: ly(pickupCircleCenterY),
    size: 6.5 * SCALE,
    borderWidth: 3.5 * SCALE,
    borderColor: black,
    color: rgb(1, 1, 1),
  });

  page2.drawText(validation.pickupTimestampLabel, {
    x: lx(77),
    y: ly(30),
    size: 16 * SCALE,
    font: fontBold,
    color: black,
  });

  const pickupAddrLines = wrapLines(
    form.pickup.address,
    fontRegular,
    14 * SCALE,
    270 * SCALE
  );
  let p2LeftY = 52;
  for (const line of pickupAddrLines) {
    page2.drawText(line, {
      x: lx(77),
      y: ly(p2LeftY),
      size: 14 * SCALE,
      font: fontRegular,
      color: mutedMid,
    });
    p2LeftY += 20;
  }

  const dropTopY = Math.max(p2LeftY + 26, 136);
  // Connecting vertical line between pickup circle and drop square
  page2.drawRectangle({
    x: lx(44),
    y: ly(dropTopY - 12),
    width: 2 * SCALE,
    height: (dropTopY - 12 - (pickupCircleCenterY + 9)) * SCALE,
    color: black,
  });

  // Drop square marker
  page2.drawRectangle({
    x: lx(38.5),
    y: ly(dropTopY + 2),
    width: 13 * SCALE,
    height: 13 * SCALE,
    borderWidth: 3.5 * SCALE,
    borderColor: black,
    color: rgb(1, 1, 1),
  });

  page2.drawText(validation.dropTimestampLabel, {
    x: lx(77),
    y: ly(dropTopY),
    size: 16 * SCALE,
    font: fontBold,
    color: black,
  });

  const dropAddrLines = wrapLines(
    form.drop.address,
    fontRegular,
    14 * SCALE,
    270 * SCALE
  );
  let p2DropY = dropTopY + 22;
  for (const line of dropAddrLines) {
    page2.drawText(line, {
      x: lx(77),
      y: ly(p2DropY),
      size: 14 * SCALE,
      font: fontRegular,
      color: mutedMid,
    });
    p2DropY += 20;
  }

  // Right Column: Route Map (350 x 358 layout px)
  const mapTopY = 12;
  const mapBottomY = mapTopY + 358;
  page2.drawImage(mapImage, {
    x: lx(371),
    y: ly(mapBottomY),
    width: 350 * SCALE,
    height: 358 * SCALE,
  });
  page2.drawRectangle({
    x: lx(371),
    y: ly(mapBottomY),
    width: 350 * SCALE,
    height: 358 * SCALE,
    borderWidth: 0.75,
    borderColor: dividerColor,
  });



  let belowMapY = Math.max(mapBottomY, p2DropY) + 30;

  // Driver / Delivery Partner Card (ONLY if supplied)
  const partnerLabel = isParcel
    ? form.deliveryPartnerName.trim()
    : form.driverName.trim();
  if (partnerLabel) {
    const cardH = 54;
    page2.drawRectangle({
      x: lx(21),
      y: ly(belowMapY + cardH),
      width: 700 * SCALE,
      height: cardH * SCALE,
      borderWidth: 1 * SCALE,
      borderColor: dividerColor,
    });
    page2.drawText(
      isParcel
        ? `Delivered by ${partnerLabel}`
        : `You rode with ${partnerLabel}`,
      {
        x: lx(39),
        y: ly(belowMapY + 33),
        size: 16 * SCALE,
        font: fontMedium,
        color: black,
      }
    );
    if (form.driverRatingStr.trim()) {
      const ratingStr = `${Number(form.driverRatingStr.trim()).toFixed(2)} ★`;
      drawRightAligned(
        page2,
        ratingStr,
        701,
        belowMapY + 33,
        fontMedium,
        16,
        black
      );
    }
    belowMapY += cardH + 28;
  }

  return pdfDoc.save();
}

export async function generatePngBlob(
  snapshot: GeneratedRecordSnapshot,
  mode: 'page1' | 'page2' | 'combined'
): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const { form, route, staticMapUrl } = snapshot;
  const serviceDef = SERVICE_DEFINITIONS[form.templateId];
  const isParcel = form.templateId === 'uber_parcel';
  const validation = validateReceiptForm(form, route, true);

  const [vehicleImg, cashImg, helpBadgeImg] = await Promise.all([
    svgToImageElement(getVehicleSvgString(isParcel)),
    svgToImageElement(getCashSvgString()),
    svgToImageElement(getHelpBadgeSvgString()),
  ]);

  let mapImg: HTMLImageElement | null = null;
  if (mode === 'page2' || mode === 'combined') {
    if (!staticMapUrl) {
      throw new Error('Pickup and drop coordinates are required before exporting Page 2 PNG.');
    }
    mapImg = await fetchImageElement(staticMapUrl);
  }

  const dpr = 2;
  const pageW = 816;
  const pageH = 1056;
  const pad = 37;
  const innerX = pad + 21; // 58px
  const contentW = 700;
  const rightX = innerX + contentW; // 758px

  const canvas = document.createElement('canvas');
  canvas.width = pageW * dpr;
  canvas.height = (mode === 'combined' ? pageH * 2 : pageH) * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pageW, mode === 'combined' ? pageH * 2 : pageH);

  const fontStack = "'Plus Jakarta Sans', sans-serif";

  const drawPage1 = (offsetY: number) => {
    ctx.save();
    ctx.translate(0, offsetY);

    ctx.fillStyle = '#000000';
    ctx.font = `700 29px ${fontStack}`;
    ctx.fillText(serviceDef.provider, innerX, pad + 30);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#4B4B4B';
    ctx.font = `400 14px ${fontStack}`;
    ctx.fillText(validation.headerDateLabel, rightX, pad + 16);
    ctx.fillText(validation.headerTimeLabel, rightX, pad + 34);
    ctx.textAlign = 'left';

    // Greeting
    ctx.fillStyle = '#000000';
    ctx.font = `700 44px ${fontStack}`;
    const greeting = isParcel
      ? `Here's your summary for your delivery, ${form.passengerName.trim()}`
      : `Thanks for riding, ${form.passengerName.trim()}`;
    const gLines = wrapCanvasText(ctx, greeting, contentW);
    let y = pad + 104;
    for (const line of gLines) {
      ctx.fillText(line, innerX, y);
      y += 52;
    }

    ctx.font = `400 18px ${fontStack}`;
    ctx.fillText(
      isParcel
        ? `We hope you enjoyed the experience ${validation.timeOfDayGreeting}.`
        : `We hope you enjoyed your ride ${validation.timeOfDayGreeting}.`,
      innerX,
      y - 12
    );
    y += 16;

    ctx.fillStyle = '#EDEDED';
    ctx.fillRect(innerX, y, contentW, 1);
    y += 52;

    // Total
    ctx.fillStyle = '#000000';
    ctx.font = `700 32px ${fontStack}`;
    ctx.fillText('Total', innerX, y);
    ctx.textAlign = 'right';
    ctx.fillText(formatINR(snapshot.computedTotal), rightX, y);
    ctx.textAlign = 'left';
    y += 26;

    ctx.fillStyle = '#EDEDED';
    ctx.fillRect(innerX, y, contentW, 1);
    y += 38;

    // Breakdown
    const suggestedFare = Number(form.suggestedFareStr || 0);
    const bookingFee = form.bookingFeeEnabled ? Number(form.bookingFeeStr || 0) : 0;
    const waitingFee = form.waitingFeeEnabled ? Number(form.waitingFeeStr || 0) : 0;
    const otherCharge = form.otherChargeEnabled ? Number(form.otherChargeStr || 0) : 0;

    const rows: Array<{ label: string; amount: number; showHelp?: boolean }> = [];
    if (!isParcel) {
      if (form.bookingFeeEnabled) rows.push({ label: 'Booking Fee', amount: bookingFee, showHelp: true });
      rows.push({ label: 'Suggested fare', amount: suggestedFare });
      if (form.waitingFeeEnabled) rows.push({ label: 'Wait Time', amount: waitingFee, showHelp: true });
    } else {
      rows.push({ label: 'Suggested fare', amount: suggestedFare });
      if (form.waitingFeeEnabled) rows.push({ label: 'Wait Time', amount: waitingFee, showHelp: true });
      if (form.bookingFeeEnabled) rows.push({ label: 'Booking Fee', amount: bookingFee, showHelp: true });
    }
    if (form.otherChargeEnabled) {
      rows.push({
        label: form.otherChargeLabel.trim() || 'Additional Charge',
        amount: otherCharge,
      });
    }

    ctx.fillStyle = '#000000';
    ctx.font = `500 16px ${fontStack}`;
    for (const r of rows) {
      ctx.fillText(r.label, innerX, y);
      if (r.showHelp) {
        const w = ctx.measureText(r.label).width;
        ctx.drawImage(helpBadgeImg, innerX + w + 8, y - 13, 15, 15);
      }
      ctx.textAlign = 'right';
      ctx.fillText(formatINR(r.amount), rightX, y);
      ctx.textAlign = 'left';
      y += 42;
    }

    ctx.fillStyle = '#EDEDED';
    ctx.fillRect(innerX, y - 10, contentW, 1);
    y += 34;

    // Payments
    ctx.fillStyle = '#000000';
    ctx.font = `700 24px ${fontStack}`;
    ctx.fillText('Payments', innerX, y);
    y += 44;

    ctx.drawImage(cashImg, innerX, y - 10, 32, 24);
    ctx.font = `500 16px ${fontStack}`;
    ctx.fillText(form.paymentMethod, innerX + 50, y - 2);
    ctx.textAlign = 'right';
    ctx.fillText(formatINR(snapshot.computedTotal), rightX, y - 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#4B4B4B';
    ctx.font = `400 14px ${fontStack}`;
    ctx.fillText(validation.paymentTimestampLabel, innerX + 50, y + 18);
    y += 46;

    ctx.fillStyle = '#EDEDED';
    ctx.fillRect(innerX, y, contentW, 1);
    y += 28;

    // Fare & Service Notice
    ctx.fillStyle = '#000000';
    ctx.font = `400 14px ${fontStack}`;
    const disc = getReceiptNoticeText(form, isParcel);
    for (const line of wrapCanvasText(ctx, disc, contentW)) {
      ctx.fillText(line, innerX, y);
      y += 20;
    }

    ctx.fillStyle = '#EDEDED';
    ctx.fillRect(innerX, y + 4, contentW, 1);
    y += 46;

    // Trip details
    ctx.fillStyle = '#000000';
    ctx.font = `700 24px ${fontStack}`;
    ctx.fillText('Trip details', innerX, y);
    y += 18;

    ctx.drawImage(vehicleImg, innerX, y, 68, 68);
    ctx.font = `700 16px ${fontStack}`;
    ctx.fillText(serviceDef.vehicleCategory, innerX + 75, y + 22);
    ctx.fillStyle = '#5E5E5E';
    ctx.font = `400 14px ${fontStack}`;
    ctx.fillText(
      `${snapshot.distanceKm.toFixed(2)} kilometers, ${snapshot.durationMinutes} minutes`,
      innerX + 75,
      y + 42
    );

    if (form.vehicleReg.trim()) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#000000';
      ctx.font = `700 16px ${fontStack}`;
      ctx.fillText('License Plate:', rightX, y + 22);
      ctx.fillStyle = '#5E5E5E';
      ctx.font = `400 14px ${fontStack}`;
      ctx.fillText(form.vehicleReg.trim().toUpperCase(), rightX, y + 42);
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#EDEDED';
    ctx.fillRect(innerX + 75, y + 60, contentW - 75, 1);

    ctx.restore();
  };

  const drawPage2 = (offsetY: number) => {
    ctx.save();
    ctx.translate(0, offsetY);

    // Left column pickup/drop (starts directly at top matching reference Page 2)
    const pickupY = pad + 26;
    ctx.beginPath();
    ctx.arc(innerX + 24, pickupY, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000000';
    ctx.stroke();

    ctx.fillStyle = '#000000';
    ctx.font = `700 16px ${fontStack}`;
    ctx.fillText(validation.pickupTimestampLabel, innerX + 56, pickupY + 4);

    ctx.fillStyle = '#5E5E5E';
    ctx.font = `400 14px ${fontStack}`;
    let lyCursor = pickupY + 26;
    for (const line of wrapCanvasText(ctx, form.pickup.address, 265)) {
      ctx.fillText(line, innerX + 56, lyCursor);
      lyCursor += 20;
    }

    const dropY = Math.max(lyCursor + 26, pad + 136);
    // Vertical line
    ctx.fillStyle = '#000000';
    ctx.fillRect(innerX + 23, pickupY + 10, 2, dropY - (pickupY + 20));

    // Drop square
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(innerX + 18, dropY - 6, 12, 12);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000000';
    ctx.strokeRect(innerX + 18, dropY - 6, 12, 12);

    ctx.fillStyle = '#000000';
    ctx.font = `700 16px ${fontStack}`;
    ctx.fillText(validation.dropTimestampLabel, innerX + 56, dropY + 4);

    ctx.fillStyle = '#5E5E5E';
    ctx.font = `400 14px ${fontStack}`;
    let dyCursor = dropY + 26;
    for (const line of wrapCanvasText(ctx, form.drop.address, 265)) {
      ctx.fillText(line, innerX + 56, dyCursor);
      dyCursor += 20;
    }

    // Right column map (350x358, 12px radius)
    const mapX = innerX + 350;
    const mapY = pad + 12;
    const mapW = 350;
    const mapH = 358;
    if (mapImg) {
      ctx.save();
      drawRoundedRectPath(ctx, mapX, mapY, mapW, mapH, 12);
      ctx.clip();
      const iw = mapImg.naturalWidth || mapW;
      const ih = mapImg.naturalHeight || mapH;
      const targetRatio = mapW / mapH;
      const srcRatio = iw / ih;
      let sx = 0;
      let sy = 0;
      let sw = iw;
      let sh = ih;
      if (srcRatio > targetRatio) {
        sw = ih * targetRatio;
        sx = (iw - sw) / 2;
      } else if (srcRatio < targetRatio) {
        sh = iw / targetRatio;
        sy = (ih - sh) / 2;
      }
      ctx.drawImage(mapImg, sx, sy, sw, sh, mapX, mapY, mapW, mapH);
      ctx.restore();
      drawRoundedRectPath(ctx, mapX, mapY, mapW, mapH, 12);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#EAEAEA';
      ctx.stroke();
    }



    let belowY = Math.max(mapY + mapH, dyCursor) + 30;
    const partnerLabel = isParcel
      ? form.deliveryPartnerName.trim()
      : form.driverName.trim();
    if (partnerLabel) {
      drawRoundedRectPath(ctx, innerX, belowY, contentW, 54, 15);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#EAEAEA';
      ctx.stroke();
      ctx.fillStyle = '#000000';
      ctx.font = `500 16px ${fontStack}`;
      ctx.fillText(
        isParcel
          ? `Delivered by ${partnerLabel}`
          : `You rode with ${partnerLabel}`,
        innerX + 18,
        belowY + 33
      );
      if (form.driverRatingStr.trim()) {
        ctx.textAlign = 'right';
        ctx.fillText(
          `${Number(form.driverRatingStr.trim()).toFixed(2)} ★`,
          rightX - 18,
          belowY + 33
        );
        ctx.textAlign = 'left';
      }
      belowY += 82;
    }

    ctx.restore();
  };

  if (mode === 'page1') {
    drawPage1(0);
  } else if (mode === 'page2') {
    drawPage2(0);
  } else {
    drawPage1(0);
    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(0, pageH - 1, pageW, 2);
    drawPage2(pageH);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('PNG export encoding failed.'))),
      'image/png'
    );
  });
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
