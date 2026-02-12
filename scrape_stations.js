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

  // Login
  await page.goto(DASH_URL, { waitUntil: "networkidle" });

  // TODO: update selectors if your login inputs are different
  await page.fill('input[name="email"]', USER);
  await page.fill('input[name="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle");

  // Stations table
  await page.goto(STATIONS_URL, { waitUntil: "networkidle" });

  // Load all rows (infinite scroll friendly)
  let last = 0;
  for (let i = 0; i < 30; i++) {
    const count = await page.locator("table tbody tr").count();
    if (count === last) break;
    last = count;
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(800);
  }

  const scrapedAt = new Date().toISOString();

  const data = await page.$$eval("table tbody tr", trs =>
    trs.map(tr => {
      const tds = Array.from(tr.querySelectorAll("td")).map(td => td.innerText.trim());

      // Venue is your 9th column => index 8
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
    .filter(r => r.venue && r.venue !== "Test")
    .map(r => [scrapedAt, r.station_id, r.station_name, r.venue, r.status, r.last_online]);

  if (rows.length) await postRows(rows);

  await browser.close();
  console.log(`Pushed ${rows.length} rows`);
})();
