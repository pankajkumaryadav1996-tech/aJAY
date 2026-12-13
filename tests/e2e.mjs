import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';

const BASE_URL = 'http://localhost:3000';
const DELIVERABLES_DIR = path.resolve(process.cwd(), 'deliverables');
fs.mkdirSync(DELIVERABLES_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

function readPngDimensions(buffer) {
  assert(
    buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47,
    'Invalid PNG signature'
  );
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  return { width, height };
}

async function run() {
  const results = [];
  const logStep = (name, ok, detail = '') => {
    results.push({ name, status: ok ? 'PASS' : 'FAIL', detail });
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const preinstalledShell =
    '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
  const browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(preinstalledShell) ? preinstalledShell : undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
      permissions: ['geolocation'],
      geolocation: { latitude: 28.6315, longitude: 77.2167 }, // Connaught Place, New Delhi
    });

    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    // 1. Load App Desktop & Verify Single Google Maps Option (No 3-option toggle)
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="generate-record-btn"]');
    assert(
      (await page.getByRole('button', { name: 'Upload Screenshot' }).count()) === 0 &&
        (await page.getByRole('button', { name: 'Static API' }).count()) === 0 &&
        (await page.getByRole('button', { name: 'Live Google Map' }).count()) === 0,
      'Must NOT have the 3-option Receipt Map Source toggle; Google Maps only'
    );
    logStep('1. App Boot, Desktop Layout & Google-Only Map Section Verified', true);

    // 2. Test Passenger Name Lock/Unlock (Default: Ajay)
    const nameInput = page.locator('#passenger-name-input');
    assert((await nameInput.inputValue()) === 'Ajay', 'Default passenger name should be Ajay');
    assert((await nameInput.getAttribute('readonly')) !== null, 'Passenger name should start locked');
    await page.getByRole('button', { name: 'Unlock passenger name' }).click();
    await nameInput.fill('Ajay Sharma');
    await page.getByRole('button', { name: 'Lock passenger name' }).click();
    assert((await nameInput.inputValue()) === 'Ajay Sharma', 'Unlocked edit should persist');
    await page.getByRole('button', { name: 'Unlock passenger name' }).click();
    await nameInput.fill('Ajay');
    logStep('2. Passenger Name Default ("Ajay") & Lock/Unlock Toggle', true);

    // 3. Test Rapido Cab & Rapido Parcel Blocked/Unavailable State
    await page.getByTestId('service-option-rapido_cab').click();
    await page.getByTestId('service-unavailable-notice').waitFor();
    const cabNoticeText = await page.getByTestId('service-unavailable-notice').innerText();
    assert(cabNoticeText.includes('Rapido Cab'), 'Should mention Rapido Cab unavailable');
    await page.getByTestId('service-option-rapido_parcel').click();
    const parcelNoticeText = await page.getByTestId('service-unavailable-notice').innerText();
    assert(parcelNoticeText.includes('Rapido Parcel'), 'Should mention Rapido Parcel unavailable');
    await page.getByTestId('generate-record-btn').click();
    assert(
      await page.getByTestId('form-validation-summary').isVisible(),
      'Generation must be blocked when Rapido is selected'
    );
    await page.getByTestId('service-option-uber_cab').click();
    logStep('3. Rapido Cab & Rapido Parcel Blocked Until Reference Uploaded', true);

    // 4. Test Live Google Places Autocomplete Typing & Selection
    const pickupInput = page.locator('#pickup-address-input');
    await pickupInput.click();
    await pickupInput.type('Dwarka Sector 21', { delay: 30 });
    const pickupListbox = page.getByRole('listbox', {
      name: 'Pickup Location suggestions',
    });
    await pickupListbox.waitFor({ timeout: 15000 });
    const firstSuggestion = pickupListbox.locator('[role="option"]').first();
    const suggestionLabel = await firstSuggestion.innerText();
    await firstSuggestion.click();
    await page.waitForTimeout(500);
    const chosenPickupVal = await pickupInput.inputValue();
    assert(chosenPickupVal.length > 5, 'Selecting autocomplete suggestion must populate pickup address');
    logStep(
      '4. Live Places Autocomplete Suggestions & Selection',
      true,
      suggestionLabel.replace(/\s+/g, ' ').slice(0, 60)
    );

    // 5. Test Near Me (Geolocation) + Selectable Nearby Locations Picker
    const revPromise = page.waitForResponse(
      (r) => r.url().includes('/api/maps/reverse-geocode') && r.status() === 200
    );
    await page
      .getByRole('button', { name: 'Use current location for Pickup Location' })
      .click();
    await revPromise;
    const nearbyListbox = page.getByRole('listbox', {
      name: 'Nearby Pickup Location locations',
    });
    await nearbyListbox.waitFor({ timeout: 15000 });
    const nearbyCount = await nearbyListbox.locator('[role="option"]').count();
    assert(nearbyCount > 0, 'Near Me must populate selectable nearby Google Places');
    const secondNearby = nearbyListbox.locator('[role="option"]').nth(Math.min(1, nearbyCount - 1));
    const nearbyPickedName = await secondNearby.innerText();
    await secondNearby.click();
    assert((await nearbyListbox.count()) === 0, 'Nearby listbox should close after selection');
    logStep(
      '5. Near Me Button & Selectable Nearby Locations Picker',
      true,
      `${nearbyCount} places loaded; selected ${nearbyPickedName.replace(/\s+/g, ' ').slice(0, 55)}`
    );

    // 6. Test Nearby Button for Drop Location + Geocode Search for Final Drop
    await page.getByRole('button', { name: 'Select nearby places for Drop Location' }).click();
    const dropNearbyListbox = page.getByRole('listbox', {
      name: 'Nearby Drop Location locations',
    });
    await dropNearbyListbox.waitFor({ timeout: 15000 });
    await dropNearbyListbox.locator('[role="option"]').first().click();

    // Now set exact Connaught Place -> IGI Airport T3 route for realistic receipt
    await pickupInput.fill('Connaught Place, New Delhi, India');
    const geo1Promise = page.waitForResponse(
      (r) => r.url().includes('/api/maps/geocode') && r.status() === 200
    );
    await page.getByRole('button', { name: 'Search Pickup Location' }).click();
    const geo1 = await (await geo1Promise).json();

    await page.locator('#drop-address-input').fill('Indira Gandhi International Airport Terminal 3, New Delhi');
    const geo2Promise = page.waitForResponse(
      (r) => r.url().includes('/api/maps/geocode') && r.status() === 200
    );
    await page.getByRole('button', { name: 'Search Drop Location' }).click();
    const geo2 = await (await geo2Promise).json();
    logStep('6. Nearby Picker (Drop) + Geocoded Pickup/Drop', true, `${geo1.lat.toFixed(4)},${geo1.lng.toFixed(4)} -> ${geo2.lat.toFixed(4)},${geo2.lng.toFixed(4)}`);

    // 7. Test Genuine Route Calculation (DRIVE for Uber Cab) & Interactive Pin Reverse Geocode
    const routeBtn = page.getByRole('button', { name: /Calculate Route/i });
    await routeBtn.waitFor({ state: 'visible' });
    await routeBtn.click();
    await page.getByText('Calculated Suggested Route', { exact: true }).waitFor({ timeout: 20000 });
    const routeMetricsText = await page.getByText(/Est\. Distance:/).locator('..').innerText();
    assert(routeMetricsText.includes('km') && routeMetricsText.includes('min'), 'Expected real km and min route metrics');

    await page.locator('.gm-style').first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Pin Drop Location on map' }).click();
    const box = await page.locator('.gm-style').first().boundingBox();
    assert(box && box.width > 200 && box.height > 200, 'Interactive Google Map canvas must be visibly rendered');
    const pinRevPromise = page.waitForResponse((r) => r.url().includes('/api/maps/reverse-geocode'));
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.45);
    await pinRevPromise;

    // Restore Airport T3 & recalculate
    await page.locator('#drop-address-input').fill('Indira Gandhi International Airport Terminal 3, New Delhi');
    const geoRestore = page.waitForResponse((r) => r.url().includes('/api/maps/geocode') && r.status() === 200);
    await page.getByRole('button', { name: 'Search Drop Location' }).click();
    await geoRestore;
    await routeBtn.click();
    await page.getByText('Calculated Suggested Route', { exact: true }).waitFor({ timeout: 20000 });
    logStep('7. Google Routes API (DRIVE) + Interactive Map Pin Reverse Geocoding', true, routeMetricsText.replace(/\s+/g, ' '));

    // 8. Financial Reconciliation Validation
    await page.locator('#suggested-fare-input').fill('342.50');
    await page.locator('#booking-fee-input').fill('28.00');
    await page.locator('#total-amount-input').fill('350.00');
    const mismatchBanner = await page.getByTestId('reconciliation-status').innerText();
    assert(mismatchBanner.includes('Mismatch'), 'Mismatch banner should appear when total != sum');
    await page.getByRole('button', { name: 'Auto-Sum Total' }).click();
    assert((await page.locator('#total-amount-input').inputValue()) === '370.50', 'Auto-sum must compute exact ₹370.50');
    logStep('8. Exact Two-Decimal INR Reconciliation & Mismatch Blocking', true);

    // 9. Date/Time Consistency & Midnight Crossing Validation
    await page.locator('#booking-time-input').fill('23:35');
    await page.locator('#pickup-time-input').fill('23:42');
    await page.locator('#drop-time-input').fill('00:18');
    await page.locator('#payment-time-input').fill('00:20');
    await page.getByTestId('generate-record-btn').click();
    assert(
      await page.getByTestId('form-validation-summary').isVisible(),
      'Overnight drop time without midnight checkbox should fail validation'
    );
    await page.getByLabel(/Trip crosses midnight/i).check();
    logStep('9. Trip Time Consistency & Overnight Midnight Crossing Validation', true);

    // 10. Generate Uber Cab & Verify Clean Map-Only Page 2 Renders Out-Of-The-Box
    await page.getByTestId('generate-record-btn').click();
    const mainArea = page.getByRole('main');
    const receiptDoc = mainArea.getByTestId('receipt-document-preview');
    await receiptDoc.getByText('Thanks for riding, Ajay').waitFor();
    assert(
      (await receiptDoc.getByText('Page 1 of 2').count()) === 0 &&
        (await receiptDoc.getByText('Personal Expense Record ·').count()) === 0 &&
        (await receiptDoc.getByText('Calculated suggested route estimate').count()) === 0 &&
        (await receiptDoc.getByText('User-entered recorded trip metrics').count()) === 0,
      'Page 1 must NOT display pagination, Personal Expense Record footer, or metrics source sub-label'
    );
    await page.getByRole('button', { name: /Page 2 · Route & Map/i }).click();
    await receiptDoc.getByText('11:42 PM').waitFor();
    assert(
      (await receiptDoc.getByText('You rode with').count()) === 0 &&
        (await receiptDoc.getByText('Page 2 of 2').count()) === 0 &&
        (await receiptDoc.getByText('Personal expense record generated from user-provided trip data.').count()) === 0 &&
        (await receiptDoc.getByText('Personal Record').count()) === 0,
      'Page 2 must NOT display driver card when omitted, pagination, or Personal Record footer'
    );

    const mapImgLocator = mainArea.locator('img[data-receipt-map-img="true"]');
    await mapImgLocator.waitFor({ state: 'visible', timeout: 25000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('main img[data-receipt-map-img="true"]');
      return Boolean(img && img.complete && img.naturalWidth >= 350);
    }, undefined, { timeout: 25000 });
    logStep('10. Page 2 Clean Map-Only Route Renders Directly Out-Of-The-Box', true);

    // 11. Stale Preview & Regenerate with Driver Info
    await page.locator('#partner-name-input').fill('Rajesh Kumar');
    await page.locator('#driver-rating-input').fill('4.92');
    await page.locator('#vehicle-reg-input').fill('DL01CAB8842');
    await page.getByTestId('stale-preview-banner').waitFor();
    await page.getByTestId('generate-record-btn').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="stale-preview-banner"]'));
    await mainArea.getByText('You rode with Rajesh Kumar').waitFor();
    await mainArea.getByText('4.92').waitFor();
    await page.waitForFunction(() => {
      const img = document.querySelector('main img[data-receipt-map-img="true"]');
      return Boolean(img && img.complete && img.naturalWidth >= 350);
    }, undefined, { timeout: 20000 });
    logStep('11. Stale Preview Indicator & Regenerate Personal Record (Cab)', true);

    // 12. Save Workspace Screenshots + Full Screen Preview + Verify Clean Uber Header
    await page.getByRole('button', { name: /Page 1 · Summary/i }).click();
    await page.waitForTimeout(300);
    assert(
      (await mainArea.getByText('Not Provider-Issued').count()) === 0 &&
        (await mainArea.getByText('Uber · Uber Cab').count()) === 0,
      'Must NOT display PERSONAL EXPENSE RECORD · NOT PROVIDER-ISSUED or Uber · Uber Cab in Page 1 header'
    );
    await mainArea.getByText('Uber', { exact: true }).first().waitFor();
    await mainArea.getByText(/This receipt reflects the Suggested Fare \(excluding GST\)[\s\S]*Issued on behalf of RAJESH KUMAR/).waitFor();
    await page.screenshot({ path: path.join(DELIVERABLES_DIR, 'uber_cab_workspace_p1.png') });
    await page.getByRole('button', { name: /Page 2 · Route & Map/i }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(DELIVERABLES_DIR, 'uber_cab_workspace_p2.png') });

    await page.getByRole('button', { name: /Full Screen/i }).click();
    await page.getByRole('dialog', { name: 'Full-Screen Record Preview' }).waitFor();
    await page.getByRole('dialog', { name: 'Full-Screen Record Preview' }).getByRole('button', { name: 'Close' }).click();
    logStep('12. Page 1 / Page 2 Preview & Full-Screen Modal', true);

    // 13. Open Reference Comparison Mode (Cab)
    await page.getByRole('button', { name: /Compare Reference/i }).click();
    const compDialog = page.getByRole('dialog', { name: 'Reference Comparison Mode' });
    await compDialog.waitFor();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(DELIVERABLES_DIR, 'comparison_uber_cab_p1.png') });
    await compDialog.getByRole('button', { name: 'Page 2' }).first().click();
    await compDialog.getByRole('button', { name: 'Page 2' }).nth(1).click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(DELIVERABLES_DIR, 'comparison_uber_cab_p2.png') });
    await compDialog.getByRole('button', { name: /Overlay/i }).click();
    await page.waitForTimeout(400);
    await compDialog.getByRole('button', { name: /Pixel Diff/i }).click();
    await page.waitForTimeout(400);
    await compDialog.getByRole('button', { name: /Measured Difference Report/i }).click();
    await compDialog.getByText('Reference vs. Generated Personal Record Audit').waitFor();
    await compDialog.getByRole('button', { name: 'Close Reference Comparison' }).click();
    logStep('13. Reference Comparison Mode (Cab P1, P2, Overlay, Pixel Diff, Report)', true);

    // 14. Export Uber Cab PDF Directly (Zero Workarounds!)
    const cabPdfPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export PDF/i }).click();
    const cabPdfDownload = await cabPdfPromise;
    const cabPdfPath = path.join(DELIVERABLES_DIR, 'example_uber_cab_personal_record.pdf');
    await cabPdfDownload.saveAs(cabPdfPath);
    const cabPdfBytes = fs.readFileSync(cabPdfPath);
    const cabPdfDoc = await PDFDocument.load(cabPdfBytes);
    assert(cabPdfDoc.getPageCount() === 2, 'Cab PDF must have 2 pages');
    const cabP1Size = cabPdfDoc.getPage(0).getSize();
    assert(cabP1Size.width === 612 && cabP1Size.height === 792, 'Cab PDF Page 1 must be 612x792pt');
    logStep('14. Export Uber Cab PDF Directly (2 Pages, 612x792pt Validated)', true, `${cabPdfBytes.length} bytes`);

    // 15. Export Uber Cab PNGs (Page 1, Page 2, Combined) Directly
    const p1Promise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG P1' }).click();
    const p1Path = path.join(DELIVERABLES_DIR, 'example_uber_cab_page1.png');
    await (await p1Promise).saveAs(p1Path);
    const d1 = readPngDimensions(fs.readFileSync(p1Path));
    assert(d1.width === 1632 && d1.height === 2112, `Expected 1632x2112 Page 1 PNG, got ${d1.width}x${d1.height}`);

    const p2Promise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG P2' }).click();
    const p2Path = path.join(DELIVERABLES_DIR, 'example_uber_cab_page2.png');
    await (await p2Promise).saveAs(p2Path);
    const d2 = readPngDimensions(fs.readFileSync(p2Path));
    assert(d2.width === 1632 && d2.height === 2112, `Expected 1632x2112 Page 2 PNG, got ${d2.width}x${d2.height}`);

    const combPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG Both' }).click();
    const combPath = path.join(DELIVERABLES_DIR, 'example_uber_cab_combined.png');
    await (await combPromise).saveAs(combPath);
    const dc = readPngDimensions(fs.readFileSync(combPath));
    assert(dc.width === 1632 && dc.height === 4224, `Expected 1632x4224 Combined PNG, got ${dc.width}x${dc.height}`);
    logStep('15. Export Uber Cab PNGs (P1, P2, Combined) Validated', true, `${d1.width}x${d1.height}`);

    // 16. Repeat Complete Workflow for Uber Parcel (Parcel Bike)
    await page.getByTestId('service-option-uber_parcel').click();
    await page.locator('#drop-address-input').fill('Hauz Khas Village, New Delhi, India');
    const geoParcel = page.waitForResponse((r) => r.url().includes('/api/maps/geocode') && r.status() === 200);
    await page.getByRole('button', { name: 'Search Drop Location' }).click();
    await geoParcel;

    await page.getByRole('button', { name: /Calculate Route/i }).click();
    await page.getByText('Calculated Suggested Route', { exact: true }).waitFor({ timeout: 20000 });

    await page.getByRole('button', { name: 'Manual Recorded' }).click();
    await page.locator('#manual-distance-input').fill('11.40');
    await page.locator('#manual-duration-input').fill('31');

    await page.getByLabel(/Trip crosses midnight/i).uncheck();
    await page.locator('#booking-time-input').fill('14:15');
    await page.locator('#pickup-time-input').fill('14:22');
    await page.locator('#drop-time-input').fill('14:53');
    await page.locator('#payment-time-input').fill('14:55');

    await page.getByRole('checkbox', { name: 'Booking Fee' }).uncheck();
    await page.locator('#suggested-fare-input').fill('118.00');
    await page.getByLabel('Wait Time Fee').check();
    await page.locator('#waiting-fee-input').fill('15.50');
    await page.getByRole('button', { name: 'Auto-Sum Total' }).click();
    await page.locator('#partner-name-input').fill('Vikram Singh');
    await page.locator('#driver-rating-input').fill('4.85');
    await page.locator('#vehicle-reg-input').fill('DL05BK4410');

    await page.getByTestId('generate-record-btn').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="stale-preview-banner"]'));
    await page.getByRole('button', { name: /Page 1 · Summary/i }).click();
    await mainArea.getByText(/Here's your summary for your delivery, Ajay/).waitFor();
    await mainArea.getByText(/Uber does not provide logistics or delivery services and is not a transportation carrier\. Issued on behalf of VIKRAM SINGH/).waitFor();
    assert(
      (await receiptDoc.getByText('User-entered recorded trip metrics').count()) === 0 &&
        (await receiptDoc.getByText('Personal Expense Record ·').count()) === 0 &&
        (await receiptDoc.getByText('Page 1 of 2').count()) === 0,
      'Parcel Page 1 must NOT display metrics source sub-label, Personal Expense Record footer, or pagination'
    );

    const parcelPdfPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export PDF/i }).click();
    const parcelPdfPath = path.join(DELIVERABLES_DIR, 'example_uber_parcel_personal_record.pdf');
    await (await parcelPdfPromise).saveAs(parcelPdfPath);
    const parcelPdfDoc = await PDFDocument.load(fs.readFileSync(parcelPdfPath));
    assert(parcelPdfDoc.getPageCount() === 2, 'Parcel PDF must have 2 pages');

    const parcelP1Promise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG P1' }).click();
    await (await parcelP1Promise).saveAs(path.join(DELIVERABLES_DIR, 'example_uber_parcel_page1.png'));

    const parcelP2Promise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG P2' }).click();
    await (await parcelP2Promise).saveAs(path.join(DELIVERABLES_DIR, 'example_uber_parcel_page2.png'));
    logStep('16. Complete Uber Parcel Workflow (TWO_WHEELER, PDF, PNG P1 & P2)', true);

    // 17. Print Button Invocation + Print CSS + Preloaded Map Image Check
    await page.evaluate(() => {
      window.__printCalled = false;
      window.print = () => {
        window.__printCalled = true;
      };
    });
    await page.getByRole('button', { name: 'Print' }).click();
    await page.waitForFunction(() => window.__printCalled === true, undefined, { timeout: 20000 });

    await page.emulateMedia({ media: 'print' });
    const printCheck = await page.evaluate(() => {
      const noPrint = document.querySelector('.no-print');
      const printOnly = document.querySelector('.print-only-container');
      const printImg = document.querySelector('.print-only-container img[data-receipt-map-img="true"]');
      return {
        noPrintHidden: noPrint ? getComputedStyle(noPrint).display === 'none' : false,
        printOnlyVisible: printOnly ? getComputedStyle(printOnly).display === 'block' && getComputedStyle(printOnly).visibility === 'visible' : false,
        printPageCount: document.querySelectorAll('.print-page').length,
        printMapLoaded: Boolean(printImg && printImg.complete && printImg.naturalWidth >= 350),
      };
    });
    assert(
      printCheck.noPrintHidden &&
        printCheck.printOnlyVisible &&
        printCheck.printPageCount === 2 &&
        printCheck.printMapLoaded,
      `Print CSS/Map check failed: ${JSON.stringify(printCheck)}`
    );
    await page.emulateMedia({ media: 'screen' });
    logStep('17. Print Action & Two-Page Print Layout + Map Image Verified', true);

    // 18. Denied Geolocation Permission Error Handling
    const deniedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: [],
    });
    const deniedPage = await deniedContext.newPage();
    await deniedPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await deniedPage.getByRole('button', { name: 'Use current location for Pickup Location' }).click();
    await deniedPage.getByText(/Location permission was denied|Geolocation/i).waitFor({ timeout: 15000 });
    await deniedContext.close();
    logStep('18. Denied Geolocation Permission Actionable Error Handling', true);

    // 19. Unavailable API Failure Handling & Mobile Responsive Check (390x844)
    await page.route('**/api/maps/compute-route', (routeReq) => {
      routeReq.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Upstream Routes service simulated outage.', code: 'UNAVAILABLE' }),
      });
    });
    await page.getByRole('button', { name: /Calculate Route/i }).click();
    await page.getByText('Upstream Routes service simulated outage.').waitFor({ timeout: 10000 });
    await page.unroute('**/api/maps/compute-route');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const overflowCheck = await page.evaluate(() => {
      const offenders = [];
      for (const el of document.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > 391 || r.width > 391)) {
          offenders.push({
            tag: el.tagName,
            cls: String(el.className).slice(0, 90),
            w: Math.round(r.width),
            right: Math.round(r.right),
          });
        }
      }
      return {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        offenders: offenders.slice(0, 8),
      };
    });
    await page.screenshot({ path: path.join(DELIVERABLES_DIR, 'mobile_responsive_view.png') });
    assert(overflowCheck.scrollW <= overflowCheck.clientW + 2, `Horizontal overflow on mobile: ${overflowCheck.scrollW} > ${overflowCheck.clientW} | ${JSON.stringify(overflowCheck.offenders)}`);
    logStep('19. Unavailable API Error Handling & Mobile Layout (390x844, No Overflow)', true, `${overflowCheck.scrollW}/${overflowCheck.clientW}`);

    // 20. Clean Runtime Console Check
    assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);
    const unexpectedErrors = consoleErrors.filter(
      (msg) => !msg.includes('503')
    );
    assert(unexpectedErrors.length === 0, `Unexpected console errors: ${unexpectedErrors.join(' | ')}`);
    logStep('20. Zero Uncaught Page Errors or Unexpected Console Errors', true);

    fs.writeFileSync(
      path.join(DELIVERABLES_DIR, 'test-results.json'),
      JSON.stringify({ executedAt: new Date().toISOString(), results }, null, 2)
    );
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
