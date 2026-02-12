import { chromium } from "playwright";

const DASH_URL = process.env.DASH_URL;
const STATIONS_URL = process.env.STATIONS_URL;
const USER = process.env.DASH_USER;
const PASS = process.env.DASH_PASS;
const SHEET_ENDPOINT = process.env.SHEET_ENDPOINT;

async function postRows(rows) {
  const res = await fetch(SHEET_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheet: "station_snapshots", rows })
  });
  if (!res.ok) throw new Error(await res.text());
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  // ---------- LOGIN (Element UI inputs) ----------
  await page.goto(DASH_URL, { waitUntil: "domcontentloaded" });

  // wait for inputs
  await page.waitForSelector(".el-input__inner", { timeout: 60000 });

  const inputs = page.locator(".el-input__inner");

  // 1st input: email/user
  await inputs.nth(0).fill(USER);

  // 2nd input: password (Element UI sometimes uses type="text" with autocomplete="new-password")
  await inputs.nth(1).fill(PASS);

  // click login button (try common texts)
  const loginBtn = page
    .locator("button")
    .filter({ hasText: /login|log in|sign in|ingresar|iniciar/i })
    .first();

  if ((await loginBtn.count()) > 0) {
    await loginBtn.click();
  } else {
    // fallback: press Enter on password field
    await inputs.nth(1).press("Enter");
  }

  await page.waitForLoadState("domcontentloaded");

  // ---------- GO TO STATIONS TABLE ----------
  await page.goto(STATIONS_URL, { waitUntil: "domcontentloaded" });

  // ---------- LOAD ALL ROWS (infinite scroll friendly) ----------
  let last = 0;
  for (let i = 0; i < 40; i++) {
    const count = await page.locator("table tbody tr").count();
    if (count === last) break;
    last = count;
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(900);
  }

  const scrapedAt = new Date().toISOString();

  // ---------- EXTRACT TABLE ----------
  const data = await page.$$eval("table tbody tr", (trs) =>
    trs.map((tr) => {
      const tds = Array.from(tr.querySelectorAll("td")).map((td) =>
        td.innerText.trim()
      );

      // Venue is 9th column => index 8 (0-based)
      return {
        station_id: tds[1] || "",
        station_name: tds[2] || "",
        status: tds[6] || "",
        last_online: tds[7] || "",
        venue: tds[8] || ""
      };
    })
  );

  const rows = data
    .filter((r) => r.venue && r.venue !== "Test")
    .map((r) => [
      scrapedAt,
      r.station_id,
      r.station_name,
      r.venue,
      r.status,
      r.last_online
    ]);

  if (rows.length) await postRows(rows);

  await browser.close();
  console.log(`Pushed ${rows.length} rows`);
})();

