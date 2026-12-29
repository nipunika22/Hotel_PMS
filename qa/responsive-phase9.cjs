#!/usr/bin/env node
/*
 * Phase 9 responsive route sweep. Uses installed Playwright + local Chrome and
 * keeps API calls isolated behind deterministic unavailable-service responses.
 * Run with: node qa/responsive-phase9.cjs [base-url]
 */
const { chromium } = require('playwright');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.argv[2] || 'http://localhost:3001';
const ROUTE_FILTER = process.env.RESPONSIVE_ROUTE_FILTER || '';
const WIDTHS = [320, 360, 375, 390, 414, 480, 481, 600, 767, 768, 820, 900, 1024, 1025, 1280, 1366, 1440, 1441, 1920];
const ROUTES = {
  public: [
    '/', '/dining', '/restaurants', '/dining/azure-tide', '/restaurants/spice-and-silk',
    '/events', '/events/weddings', '/offers', '/offers/stay', '/login', '/register'
  ],
  customer: [
    '/profile', '/my-bookings', '/notifications', '/payment/success', '/payment/cancel'
  ],
  staff: [
    '/admin-dashboard', '/dashboard', '/reservations', '/reservations/new',
    '/guests', '/guests/new', '/rooms', '/rooms/new', '/rooms/dashboard',
    '/housekeeping', '/maintenance', '/lost-and-found', '/admin/restaurants',
    '/admin/restaurants/dashboard', '/admin/restaurants/cost-management', '/admin/menu-management',
    '/admin/dining-offers', '/admin/events', '/admin/events/dashboard', '/admin/finance',
    '/admin/payments', '/invoices', '/expenses', '/expenses/new',
    '/reports', '/staff-attendance', '/admin/attendance', '/travel-agents',
    '/travel-agents/commissions', '/travel-agents/new', '/notifications', '/admin/notifications'
  ],
  super_admin: [
    '/super-admin/dashboard', '/super-admin/properties', '/super-admin/admins', '/super-admin/staff',
    '/super-admin/users', '/super-admin/attendance', '/super-admin/roles', '/super-admin/reservations',
    '/super-admin/rooms', '/super-admin/customers', '/super-admin/reports', '/super-admin/audit-logs',
    '/super-admin/settings'
  ]
};
const VISUAL_ROUTES = new Set([
  '/', '/login', '/register', '/profile', '/my-bookings', '/admin-dashboard', '/reservations/new',
  '/guests', '/guests/new', '/rooms', '/rooms/new', '/rooms/dashboard', '/housekeeping', '/maintenance', '/lost-and-found',
  '/dining', '/events', '/events/weddings', '/admin/restaurants/dashboard', '/admin/events/dashboard',
  '/admin/finance', '/admin/payments', '/invoices', '/expenses/new', '/reports', '/staff-attendance',
  '/travel-agents', '/travel-agents/commissions', '/notifications', '/admin/notifications', '/super-admin/dashboard'
]);
const SCREENSHOT_DIR = path.join(os.tmpdir(), 'hotel-pms-responsive-phase9');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const ERRORS = [];
const ROUTE_RESULTS = [];
const OVERFLOWS = [];
const SMOKES = [];

function smoke(name, passed, detail = '') {
  SMOKES.push({ name, passed: Boolean(passed), detail });
  console.log(`${passed ? 'PASS' : 'FAIL'} INTERACTION ${name}${detail ? `: ${detail}` : ''}`);
}

async function main() {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--no-sandbox']
  });

  try {
    for (const [role, routes] of Object.entries(ROUTES)) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
      if (role !== 'public') {
        await context.addInitScript((userRole) => {
          localStorage.setItem('token', 'responsive-phase9-local-placeholder');
          localStorage.setItem('user', JSON.stringify({
            _id: 'responsive-qa-user', name: 'Responsive QA User', email: 'responsive-qa@example.invalid',
            role: userRole === 'staff' ? 'admin' : userRole,
            departmentAdmin: false, adminDepartments: [], adminPermissions: []
          }));
        }, role);
      }
      await context.route('**/api/**', (route) => route.fulfill({
        status: 503,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ error: 'Responsive QA: API isolated' })
      }));

      const page = await context.newPage();
      page.setDefaultTimeout(2500);
      page.on('pageerror', (error) => ERRORS.push({ role, route: page.url(), message: error.message }));

      for (const route of routes.filter((candidate) => !ROUTE_FILTER || candidate.includes(ROUTE_FILTER))) {
        let navigationError = null;
        try {
          await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
          await page.waitForTimeout(350);
        } catch (error) {
          navigationError = error.message;
        }

        // Hide transient notifications from deliberately isolated API failures. Keep the
        // React-owned DOM intact so the layout sweep cannot trigger removeChild races.
        await page.addStyleTag({ content: '.Toastify__toast-container { display: none !important; }' }).catch(() => {});

        const result = { role, route, finalPath: new URL(page.url()).pathname, title: '', widths: [], navigationError };
        try {
          result.title = (await page.locator('h1').first().innerText({ timeout: 1200 })).trim().replace(/\s+/g, ' ').slice(0, 90);
        } catch (_) {
          result.title = (await page.locator('body').innerText().catch(() => '')).trim().replace(/\s+/g, ' ').slice(0, 90);
        }

        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 844 });
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(180);
          const metrics = await page.evaluate(() => {
            const vw = document.documentElement.clientWidth || innerWidth;
            const doc = document.documentElement.scrollWidth;
            const body = document.body?.scrollWidth || 0;
            const outside = [...document.querySelectorAll('body *')].map((element) => {
              const style = getComputedStyle(element);
              const rect = element.getBoundingClientRect();
              return { element, style, rect };
            }).filter(({ element, style, rect }) => style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.right > vw + 2)
              .sort((a, b) => b.rect.right - a.rect.right).slice(0, 6).map(({ element, style, rect }) => ({
                tag: element.tagName,
                className: typeof element.className === 'string' ? element.className : '',
                text: (element.innerText || '').trim().slice(0, 48),
                left: Math.round(rect.left),
                right: Math.round(rect.right),
                width: Math.round(rect.width),
                position: style.position,
                overflowX: style.overflowX,
                parent: element.parentElement ? `${element.parentElement.tagName}.${String(element.parentElement.className || '').replace(/\s+/g, '.')}` : ''
              }));
            const visibleFixedOutside = [...document.querySelectorAll('body *')].filter((element) => {
              const style = getComputedStyle(element);
              if (!['fixed', 'sticky'].includes(style.position) || style.display === 'none' || style.visibility === 'hidden') return false;
              const rect = element.getBoundingClientRect();
              return rect.width > 0 && (rect.left < -2 || rect.right > vw + 2);
            }).slice(0, 5).map((element) => ({
              tag: element.tagName,
              className: typeof element.className === 'string' ? element.className : '',
              left: Math.round(element.getBoundingClientRect().left),
              right: Math.round(element.getBoundingClientRect().right)
            }));
            return {
              viewport: innerWidth,
              scrollX,
              document: doc,
              body,
              horizontalOverflow: doc > vw + 2 || body > vw + 2,
              outside,
              visibleFixedOutside,
              headings: [...document.querySelectorAll('h1,h2')].slice(0, 8).map((h) => h.innerText.trim()).filter(Boolean)
            };
          });
          result.widths.push({ requested: width, ...metrics });
          if (metrics.horizontalOverflow) OVERFLOWS.push({ role, route, ...metrics });
          if (VISUAL_ROUTES.has(route) && (width === 320 || width === 1440)) {
            const safeRoute = route === '/' ? 'home' : route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
            const screenshot = path.join(SCREENSHOT_DIR, `${role}-${safeRoute}-${width}.png`);
            await page.screenshot({ path: screenshot, timeout: 10000, animations: 'disabled' });
          }
        }
        ROUTE_RESULTS.push(result);
        console.log(`ROUTE ${role} ${route} -> ${result.finalPath} | ${result.title || '(no heading)'} | ${result.widths.filter((x) => x.horizontalOverflow).length} overflow widths`);
      }
      await context.close();
    }

    if (!ROUTE_FILTER) {
    const publicContext = await browser.newContext({ viewport: { width: 320, height: 844 } });
    await publicContext.route('**/api/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Responsive QA: API isolated"}' }));
    const publicPage = await publicContext.newPage();
    await publicPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    const navButton = publicPage.getByRole('button', { name: 'Open Navigation Menu' });
    await navButton.waitFor({ state: 'visible', timeout: 10000 });
    const navDiagnostic = await publicPage.evaluate(() => Object.fromEntries(['.dest-nav', '.dest-nav-container', '.dest-nav-left', '.dest-nav-center', '.dest-nav-right', '.dest-brand-link', '.dest-book-btn', '.dest-mobile-menu-btn'].map((selector) => {
      const element = document.querySelector(selector);
      if (!element) return [selector, null];
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return [selector, { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width), display: style.display, flexShrink: style.flexShrink, minWidth: style.minWidth, transform: style.transform }];
    })));
    await publicPage.screenshot({ path: path.join(os.tmpdir(), 'hotel-pms-home-320.png') });
    console.log(`MOBILE_NAV_BOUNDS ${JSON.stringify(navDiagnostic)}`);
    await navButton.click({ timeout: 2500 });
    await publicPage.waitForTimeout(320);
    const drawerBox = await publicPage.locator('.dest-drawer-panel').boundingBox();
    smoke('public mobile navigation opens in viewport', Boolean(drawerBox && drawerBox.x >= -8 && drawerBox.x < 30), JSON.stringify(drawerBox));
    await publicPage.getByRole('button', { name: 'Close menu' }).click({ timeout: 2500 });
    await publicPage.waitForTimeout(280);
    smoke('public mobile navigation closes', (await publicPage.locator('.dest-drawer-panel').boundingBox())?.x < 0);
    await publicPage.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await publicPage.locator('#login-submit-button').click();
    smoke('login empty-submit validation', await publicPage.locator('.auth-error-banner').innerText().then((s) => s.includes('both your email address and password')));
    await publicPage.getByRole('button', { name: 'Show password' }).click();
    smoke('login password visibility toggle', await publicPage.locator('#login-password').getAttribute('type') === 'text');
    await publicPage.goto(`${BASE}/register`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await publicPage.locator('#register-submit-button').click();
    smoke('registration empty-submit validation', await publicPage.locator('.auth-error-banner').innerText().then((s) => s.includes('first name')));
    await publicContext.close();

    const adminContext = await browser.newContext({ viewport: { width: 320, height: 844 } });
    await adminContext.addInitScript(() => {
      localStorage.setItem('token', 'responsive-phase9-local-placeholder');
      localStorage.setItem('user', JSON.stringify({ _id: 'responsive-qa-user', name: 'Responsive QA User', email: 'responsive-qa@example.invalid', role: 'admin', departmentAdmin: false, adminDepartments: [], adminPermissions: [] }));
    });
    await adminContext.route('**/api/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Responsive QA: API isolated"}' }));
    const adminPage = await adminContext.newPage();
    await adminPage.goto(`${BASE}/admin-dashboard`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    const sidebarToggle = adminPage.getByRole('button', { name: /Toggle navigation menu/i });
    await sidebarToggle.waitFor({ state: 'attached', timeout: 10000 });
    const sidebarBounds = await sidebarToggle.boundingBox();
    console.log(`STAFF_MENU_BOUNDS ${JSON.stringify(sidebarBounds)}`);
    await adminPage.screenshot({ path: path.join(os.tmpdir(), 'hotel-pms-staff-320.png') });
    await sidebarToggle.click({ timeout: 2500 });
    smoke('staff mobile sidebar opens', await adminPage.locator('.sidebar.open').count() === 1);
    await adminPage.locator('.sidebar-overlay.active').click({ force: true, position: { x: 310, y: 400 } });
    await adminPage.waitForTimeout(280);
    smoke('staff mobile sidebar overlay closes menu', await adminPage.locator('.sidebar.open').count() === 0);
    await adminPage.goto(`${BASE}/reservations/new`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    const guestQuery = adminPage.getByPlaceholder('Search by name, phone, email...');
    const guestSearch = adminPage.getByRole('button', { name: 'Search guests' });
    const disabledBefore = await guestSearch.isDisabled();
    await guestQuery.fill('ma');
    smoke('reservation guest-search validation and enablement', disabledBefore && !(await guestSearch.isDisabled()));
    await adminPage.goto(`${BASE}/admin/notifications`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await adminPage.getByRole('button', { name: 'Compose Notification' }).click();
    const composeBounds = await adminPage.locator('.admin-modal-card').boundingBox();
    smoke('notification compose modal fits mobile viewport', Boolean(composeBounds && composeBounds.x >= 0 && composeBounds.x + composeBounds.width <= 320));
    await adminPage.locator('.admin-modal-close-btn').click();
    smoke('notification compose modal closes', await adminPage.locator('.admin-modal-card').count() === 0);
    await adminContext.close();
    }
  } finally {
    await browser.close();
  }

  const report = {
    base: BASE,
    widths: WIDTHS,
    routes: ROUTE_RESULTS,
    overflowCount: OVERFLOWS.length,
    overflows: OVERFLOWS,
    pageErrors: ERRORS,
    interactions: SMOKES
  };
  if (ROUTE_FILTER) {
    console.log('RESPONSIVE_PHASE9_SUMMARY ' + JSON.stringify({
      routes: ROUTE_RESULTS.map(({ role, route, finalPath, title, navigationError }) => ({ role, route, finalPath, title, navigationError })),
      overflows: OVERFLOWS.map(({ role, route, viewport, document, body, outside }) => ({ role, route, viewport, document, body, outside })),
      pageErrors: ERRORS,
      interactions: SMOKES
    }));
  } else {
    console.log(`SUMMARY ${ROUTE_RESULTS.length} routes × ${WIDTHS.length} widths; ${OVERFLOWS.length} overflow combinations; ${ERRORS.length} page errors`);
    console.log(`SCREENSHOTS ${SCREENSHOT_DIR}`);
    console.log(`INTERACTIONS ${SMOKES.filter((x) => x.passed).length}/${SMOKES.length} passed`);
    for (const issue of OVERFLOWS) console.log(`OVERFLOW ${issue.role} ${issue.route} ${issue.viewport}px doc=${issue.document} body=${issue.body} outside=${JSON.stringify(issue.outside)}`);
    for (const error of ERRORS) console.log(`PAGE_ERROR ${error.role} ${error.route}: ${error.message}`);
  }
  if (ERRORS.length || SMOKES.some((x) => !x.passed)) process.exitCode = 2;
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
