const SHEET_ENDPOINT = process.env.SHEET_ENDPOINT;
const INTERVAL_MINUTES = Number(process.env.INTERVAL_MINUTES || "10");

async function getSheet(name) {
  const res = await fetch(`${SHEET_ENDPOINT}?sheet=${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()).values;
}

async function postUptime(rows) {
  const res = await fetch(SHEET_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheet: "daily_uptime", rows })
  });
  if (!res.ok) throw new Error(await res.text());
}

function hhmmToMin(s) {
  const [h, m] = String(s).split(":").map(Number);
  return h * 60 + m;
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function weekdayKey(d) {
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][d.getUTCDay()];
}

(async () => {
  // Yesterday (UTC). If you want Colombia time later, we’ll shift it.
  const now = new Date();
  const y = new Date(now);
  y.setUTCDate(now.getUTCDate() - 1);
  const target = isoDate(y);

  const vh = await getSheet("venue_hours");
  const snaps = await getSheet("station_snapshots");

  // venue_hours map
  const vhHeader = vh[0];
  const vhIdx = Object.fromEntries(vhHeader.map((h, i) => [h, i]));
  const venueMap = new Map();
  for (let i = 1; i < vh.length; i++) {
    const row = vh[i];
    const venue = row[vhIdx.venue_name];
    if (venue) venueMap.set(venue, row);
  }

  // station_snapshots index
  const sHeader = snaps[0];
  const sIdx = Object.fromEntries(sHeader.map((h, i) => [h, i]));

  // group by station for that date
  const groups = new Map();
  for (let i = 1; i < snaps.length; i++) {
    const r = snaps[i];
    const scrapedAt = r[sIdx.scraped_at];
    if (!scrapedAt) continue;

    const date = String(scrapedAt).slice(0, 10);
    if (date !== target) continue;

    const stationId = r[sIdx.station_id];
    const stationName = r[sIdx.station_name];
    const venue = r[sIdx.venue_name];
    const status = r[sIdx.status];

    if (!venueMap.has(venue)) continue;

    const key = `${stationId}__${target}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ scrapedAt, stationId, stationName, venue, status });
  }

  const wd = weekdayKey(new Date(`${target}T12:00:00Z`));
  const out = [];

  for (const arr of groups.values()) {
    arr.sort((a, b) => new Date(a.scrapedAt) - new Date(b.scrapedAt));
    const { stationId, stationName, venue } = arr[0];

    const row = venueMap.get(venue);
    const open = row[vhIdx[`${wd}_open`]];
    const close = row[vhIdx[`${wd}_close`]];
    if (!open || !close) continue;

    const openMin = hhmmToMin(open);
    const closeMin = hhmmToMin(close);

    let openBuckets = 0;
    let onlineBuckets = 0;

    for (const s of arr) {
      const dt = new Date(s.scrapedAt);
      const mins = dt.getUTCHours() * 60 + dt.getUTCMinutes();
      if (mins >= openMin && mins < closeMin) {
        openBuckets++;
        if (String(s.status).toLowerCase().includes("online")) onlineBuckets++;
      }
    }

    const openMinutes = openBuckets * INTERVAL_MINUTES;
    const onlineMinutes = onlineBuckets * INTERVAL_MINUTES;
    const uptime = openMinutes ? onlineMinutes / openMinutes : "";

    out.push([
      target,
      stationId,
      stationName,
      venue,
      openMinutes,
      onlineMinutes,
      uptime === "" ? "" : Number(uptime.toFixed(4))
    ]);
  }

  if (out.length) await postUptime(out);
  console.log(`Wrote ${out.length} uptime rows for ${target}`);
})();
