/* WP Monatsübersicht 2.0.0 · keine externen Bibliotheken · nur lesender HA-Zugriff */
const VERSION = "2.0.0";
const KEYS = [
  "electricity", "heating", "hot_water",
  "taz_heating", "taz_hot_water",
  "runtime", "starts", "heater", "defrost",
  "flow_temp", "return_temp", "temperature",
];
const TABLE_KEYS = [
  "electricity", "heating", "hot_water",
  "taz_heating", "taz_hot_water",
  "runtime", "starts", "runtime_per_start",
  "heater", "defrost",
  "flow_temp", "return_temp", "temperature",
];

const FIELD_META = {
  electricity:       { label: "Strom",       unit: "kWh",         kind: "energy",      decimals: 2, weight: 8.0 },
  heating:           { label: "Heizen",      unit: "kWh",         kind: "energy",      decimals: 2, weight: 8.5 },
  hot_water:         { label: "Warmwasser",  unit: "kWh",         kind: "energy",      decimals: 2, weight: 8.5 },
  taz_heating:       { label: "TAZ Heizen",  unit: "Arbeitszahl", kind: "taz",         decimals: 2, weight: 8.0 },
  taz_hot_water:     { label: "TAZ WW",      unit: "Arbeitszahl", kind: "taz",         decimals: 2, weight: 8.0 },
  runtime:           { label: "Laufzeit",    unit: "h",           kind: "duration",    decimals: 2, weight: 7.5 },
  starts:            { label: "Starts",      unit: "Anzahl",      kind: "count",       decimals: 0, weight: 6.5 },
  runtime_per_start: { label: "Ø Start",     unit: "h",           kind: "ratio",       decimals: 2, weight: 7.5 },
  heater:            { label: "Heizstab",    unit: "Schaltungen", kind: "count",       decimals: 0, weight: 7.5 },
  defrost:           { label: "Abtauen",     unit: "Zähler",      kind: "count",       decimals: 0, weight: 7.0 },
  flow_temp:         { label: "Ø VL",        unit: "°C",          kind: "temperature", decimals: 1, weight: 7.0 },
  return_temp:       { label: "Ø RL",        unit: "°C",          kind: "temperature", decimals: 1, weight: 7.0 },
  temperature:       { label: "Ø AT",        unit: "°C",          kind: "temperature", decimals: 1, weight: 7.0 },
};

const finite = value => typeof value === "number" && Number.isFinite(value);
const numericState = value => typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (value, decimals = 2) => finite(value) ? new Intl.NumberFormat("de-DE", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Math.abs(value) < 1e-9 ? 0 : value) : "—";
const formatters = new Map();

function cleanList(value) {
  const arr = Array.isArray(value) ? value : (typeof value === "string" ? [value] : []);
  return [...new Set(arr.map(v => typeof v === "string" ? v.trim() : "").filter(Boolean))];
}

function zonedParts(ms, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }));
  }
  const parts = Object.fromEntries(formatters.get(timeZone).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return Object.fromEntries(["year", "month", "day", "hour", "minute", "second"].map(k => [k, Number(parts[k])]));
}

function zonedMidnight(year, month, day, timeZone) {
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  for (let i = 0; i < 5; i++) {
    const p = zonedParts(guess, timeZone);
    const correction = target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += correction;
    if (!correction) break;
  }
  return guess;
}

const monthKey = parts => `${parts.year}-${String(parts.month).padStart(2, "0")}`;

function monthBounds(month, timeZone) {
  const [year, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, m, 1));
  return {
    year, month: m,
    days: new Date(Date.UTC(year, m, 0)).getUTCDate(),
    start: zonedMidnight(year, m, 1, timeZone),
    end: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, 1, timeZone),
  };
}

function unitFactor(kind, unit) {
  if (kind === "duration") return ({ h: 1, hr: 1, hrs: 1, min: 1 / 60, s: 1 / 3600, ms: 1 / 3600000, d: 24, "": 1 })[unit ?? ""] ?? null;
  if (kind === "energy") return ({ kWh: 1, Wh: 0.001, MWh: 1000, J: 1 / 3600000, kJ: 1 / 3600, MJ: 1 / 3.6, "": 1 })[unit ?? ""] ?? null;
  return 1;
}

function getColumnWidths(tableKeys) {
  const weights = [7.5, ...tableKeys.map(k => FIELD_META[k]?.weight ?? 7.5)];
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => (w / sum) * 100);
}

function normaliseConfig(config = {}) {
  const entities = config.entities ?? {};
  const sources = {};
  const activeKeys = [];

  for (const key of KEYS) {
    const raw = entities[key];
    const meta = FIELD_META[key];
    let statistics = [], daily = null, monthly = null, month_statistics = [], extra = {};

    if (typeof raw === "string") {
      statistics = cleanList(raw);
      if (meta.kind === "taz" && statistics.length) daily = statistics[0];
    } else if (Array.isArray(raw)) {
      statistics = cleanList(raw);
    } else if (raw && typeof raw === "object") {
      extra = raw;
      statistics = cleanList(raw.statistics ?? raw.entity);
      daily = typeof raw.daily === "string" && raw.daily.trim() ? raw.daily.trim() : null;
      monthly = typeof raw.monthly === "string" && raw.monthly.trim() ? raw.monthly.trim() : null;
      month_statistics = cleanList(raw.month_statistics);
      if (meta.kind === "taz" && !daily && statistics.length === 1) daily = statistics[0];
      if (!statistics.length && daily && meta.kind !== "taz") statistics = [daily];
    }

    const hasDaily = statistics.length > 0 || Boolean(daily);
    const hasMonthly = Boolean(monthly) || month_statistics.length > 0;
    const enabled = hasDaily || hasMonthly;

    if (enabled) {
      sources[key] = {
        ...meta,
        ...extra,
        statistics,
        daily,
        monthly,
        month_statistics,
        hasDaily,
        hasMonthly,
      };
      activeKeys.push(key);
    }
  }

  const rawRatio = entities.runtime_per_start;
  let ratioEnabled = false;
  let ratioSource = { ...FIELD_META.runtime_per_start, daily: null };

  if (rawRatio !== false) {
    if (typeof rawRatio === "string" && rawRatio.trim()) {
      ratioSource.daily = rawRatio.trim();
      ratioEnabled = true;
    } else if (rawRatio && typeof rawRatio === "object") {
      const d = typeof (rawRatio.daily ?? rawRatio.entity) === "string" ? (rawRatio.daily ?? rawRatio.entity).trim() : null;
      ratioSource = { ...ratioSource, ...rawRatio, daily: d || null };
      ratioEnabled = Boolean(d) || (Boolean(sources.runtime) && Boolean(sources.starts));
    } else if (sources.runtime && sources.starts) {
      ratioEnabled = true;
    }
  }
  if (ratioEnabled) sources.runtime_per_start = ratioSource;

  const activeTableKeys = TABLE_KEYS.filter(key => {
    const s = sources[key];
    if (!s) return false;
    return s.kind === "taz" ? s.hasDaily : true;
  });

  const factor = Number(config.defrost_factor ?? 1);
  if (!Number.isFinite(factor) || factor <= 0) throw new Error("defrost_factor muss größer als 0 sein.");

  const archiveStart = (typeof config.archive_start === "string" && config.archive_start.trim()) ? config.archive_start.trim() : "2023-01";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(archiveStart)) throw new Error("archive_start muss JJJJ-MM entsprechen.");

  const energyType = config.energy_type === "heat" ? "heat" : "environment";
  const theme = ["light", "dark", "auto"].includes(config.theme) ? config.theme : "auto";

  return {
    ...config,
    title: config.title ?? "WP Monatsübersicht",
    subtitle: config.subtitle ?? "",
    archive_start: archiveStart,
    refresh_seconds: config.refresh_seconds ?? 300,
    compact: Boolean(config.compact),
    energy_type: energyType,
    theme,
    sources,
    activeKeys,
    activeTableKeys,
    defrost_factor: factor,
  };
}

function supportsStatistic(meta, kind) {
  const measured = Boolean(meta?.has_mean || Number(meta?.mean_type) === 1);
  return kind === "temperature" || kind === "taz" ? measured : Boolean(meta?.has_sum || measured);
}

function decodeTazArchive(encoded, month) {
  if (!finite(encoded) || encoded < 20000101000) return null;
  const date = Math.floor(encoded / 1000), stamp = String(date);
  if (!/^\d{8}$/.test(stamp) || `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}` !== month) return null;
  const day = Number(stamp.slice(6)), value = Math.round((encoded - date * 1000) * 100) / 100;
  const maxDay = new Date(Date.UTC(Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)), 0)).getUTCDate();
  if (day < 1 || day > maxDay) return null;
  return { day, value: value >= 999 ? null : value, partial: value >= 999 };
}

function tazDayValues(source, statistics, history, states, month, timeZone, now) {
  const cells = new Map();
  const bounds = monthBounds(month, timeZone);

  for (const id of source.statistics) {
    for (const sample of [...(statistics[id] ?? [])].sort((a, b) => a.start - b.start)) {
      const start = Number(sample.start);
      if (!Number.isFinite(start) || start >= now) continue;
      const decoded = decodeTazArchive(sample.max, month);
      if (decoded) {
        cells.set(decoded.day, { ...decoded, known: true, sourceId: id, method: "Tagesabschluss" });
        continue;
      }
      if (start >= bounds.start && start < bounds.end) {
        const rawVal = finite(sample.state) ? sample.state : (finite(sample.mean) ? sample.mean : sample.max);
        if (finite(rawVal) && rawVal >= 0 && rawVal < 100) {
          const p = zonedParts(start, timeZone);
          const existing = cells.get(p.day);
          if (!existing || existing.method !== "Tagesabschluss") {
            cells.set(p.day, { day: p.day, value: rawVal, partial: false, known: true, sourceId: id, method: "Statistik: letzter Tageswert" });
          }
        }
      }
    }
    const current = decodeTazArchive(numericState(states?.[id]?.state), month);
    if (current) cells.set(current.day, { ...current, known: true, sourceId: id, method: "Tagesabschluss" });
  }

  const dailyId = source.daily ?? source.statistics[0];
  if (dailyId) {
    const past = new Map();
    for (const event of [...(history[dailyId] ?? [])].sort((a, b) => (a.lu ?? 0) - (b.lu ?? 0))) {
      const start = finite(event.lu) ? event.lu * 1000 : Date.parse(event.last_updated ?? event.last_changed ?? "");
      if (!Number.isFinite(start) || start >= now) continue;
      const p = zonedParts(start, timeZone);
      if (monthKey(p) !== month) continue;
      const value = typeof (event.s ?? event.state) === "number" ? (event.s ?? event.state) : numericState(event.s ?? event.state);
      past.set(p.day, { value: finite(value) && value >= 0 && value < 100 ? value : null, partial: true, known: true, sourceId: dailyId, method: "Verlauf: letzter Tageswert", history: true });
    }
    for (const [day, cell] of past) if (!cells.has(day)) cells.set(day, cell);

    const today = zonedParts(now, timeZone), live = numericState(states?.[dailyId]?.state);
    if (month === monthKey(today) && live !== null && live >= 0 && live < 100) {
      cells.set(today.day, { value: live, partial: false, known: true, sourceId: dailyId, live: true, method: "Aktueller Tageswert" });
    }
  }
  return cells;
}

function mazMonthValue(source, statistics, history, states, month, timeZone, now) {
  if (!source.hasMonthly) return { value: null, partial: false };
  if (month === monthKey(zonedParts(now, timeZone)) && source.monthly) {
    const live = numericState(states?.[source.monthly]?.state);
    if (live !== null && live >= 0 && live < 100) return { value: live, partial: false, sourceId: source.monthly, method: "Aktuelle MAZ" };
  }

  let archived = null;
  const decode = encoded => {
    if (!finite(encoded) || encoded < 200001000) return null;
    const stamp = Math.floor(encoded / 1000);
    if (String(stamp) !== month.replace("-", "")) return null;
    const value = Math.round((encoded - stamp * 1000) * 100) / 100;
    return { value: value >= 999 ? null : value, partial: value >= 999 };
  };

  const bounds = monthBounds(month, timeZone);
  const statIds = [...new Set([...(source.month_statistics ?? []), ...(source.monthly ? [source.monthly] : [])])];

  for (const id of statIds) {
    for (const sample of [...(statistics[id] ?? [])].sort((a, b) => a.start - b.start)) {
      const start = Number(sample.start);
      if (!Number.isFinite(start) || start >= now) continue;
      const decoded = decode(sample.max);
      if (decoded) {
        archived = { ...decoded, sourceId: id, method: "Monatsabschluss" };
        continue;
      }
      if (start >= bounds.start && start < bounds.end) {
        const rawVal = finite(sample.state) ? sample.state : (finite(sample.mean) ? sample.mean : sample.max);
        if (finite(rawVal) && rawVal >= 0 && rawVal < 100 && archived?.method !== "Monatsabschluss") {
          archived = { value: rawVal, partial: false, sourceId: id, method: "Statistik: letzter Monatswert" };
        }
      }
    }
    const decodedLive = decode(numericState(states?.[id]?.state));
    if (decodedLive) archived = { ...decodedLive, sourceId: id, method: "Monatsabschluss" };
  }
  if (archived) return archived;

  if (source.monthly) {
    let endpoint = null;
    for (const event of history[source.monthly] ?? []) {
      const start = finite(event.lu) ? event.lu * 1000 : Date.parse(event.last_updated ?? event.last_changed ?? "");
      if (!Number.isFinite(start) || start >= now) continue;
      const p = zonedParts(start, timeZone);
      if (monthKey(p) !== month || (endpoint && start < endpoint.time)) continue;
      const value = numericState(event.s ?? event.state);
      endpoint = { value: value !== null && value >= 0 && value < 100 ? value : null, partial: p.day !== bounds.days, sourceId: source.monthly, method: "Verlauf: letzter Monatswert", time: start };
    }
    if (endpoint) return endpoint;
  }
  return { value: null, partial: true };
}

function energyPeriod(source, id) {
  return source.periods?.[id] ?? source.period ?? (/(?:_monat|_monatsverbrauch|_monthly)$/.test(id) ? "monthly" : "daily");
}

function groupSeries(values, source, meta, bounds, timeZone, now, states) {
  const groups = new Map();
  const currentUnit = states?.[meta?.statistic_id]?.attributes?.unit_of_measurement;
  const displayUnit = currentUnit ?? meta?.display_unit_of_measurement ?? meta?.statistics_unit_of_measurement ?? meta?.unit_of_measurement;
  const factor = source.kind === "duration" ? unitFactor("duration", displayUnit) : 1;
  if (factor === null) return groups;
  const measuredEnergy = source.kind === "energy" && !meta.has_sum;
  const lifetime = source.kind === "duration" || source.kind === "count";
  let previous = null;

  for (const sample of [...(values ?? [])].sort((a, b) => a.start - b.start)) {
    const start = Number(sample.start);
    if (!Number.isFinite(start) || start >= bounds.end || start >= now) continue;
    const absolute = finite(sample.state) ? sample.state : sample.max;
    if (start < bounds.start) {
      if (lifetime && finite(absolute) && absolute >= 0 && (!previous || absolute >= previous.value)) previous = { value: absolute, time: start };
      continue;
    }
    const p = zonedParts(start, timeZone);
    if (!groups.has(p.day)) {
      groups.set(p.day, {
        value: null, hours: new Set(), tempSum: 0, tempCount: 0, last: null,
        sourceId: meta.statistic_id, partial: false, warnings: [],
        method: lifetime ? "counter" : measuredEnergy ? "end_value" : "change",
      });
    }
    const group = groups.get(p.day);
    let value = source.kind === "temperature" ? sample.mean : measuredEnergy ? sample.max : sample.change;

    if (lifetime && finite(absolute) && absolute >= 0) {
      if (previous && absolute < previous.value) {
        group.partial = true;
        group.warnings.push("Rücksprung des Gesamtzählers ignoriert");
        continue;
      }
      value = previous ? absolute - previous.value : sample.change;
      const allowed = previous ? Math.max(1, (start - previous.time) / 3600000) + 1 : 26;
      if (source.kind === "duration" && finite(value) && value * factor > allowed) {
        group.partial = true;
        group.warnings.push("Unplausibler Laufzeit-Zählersprung ignoriert");
        previous = { value: absolute, time: start };
        continue;
      }
      if (!previous || absolute > previous.value) previous = { value: absolute, time: start };
    }
    if (!finite(value) || (source.kind !== "temperature" && value < -1e-7)) continue;
    const hour = Math.floor(start / 3600000);
    if (group.hours.has(hour)) continue;
    group.hours.add(hour);

    if (source.kind === "temperature") {
      group.tempSum += value;
      group.tempCount++;
      group.value = group.tempSum / group.tempCount;
    } else if (measuredEnergy) {
      group.value = Math.max(0, value);
    } else {
      group.value = (group.value ?? 0) + Math.max(0, value) * factor;
    }
    group.last = sample;
    group.factor = factor;
    group.lastAbsolute = lifetime && finite(absolute) ? absolute : null;
  }

  if (measuredEnergy && energyPeriod(source, meta.statistic_id) === "monthly") {
    for (const [day, group] of [...groups.entries()].sort((a, b) => b[0] - a[0])) {
      if (day === 1) continue;
      const before = groups.get(day - 1);
      if (!before || !finite(before.value) || !finite(group.value) || group.value < before.value) {
        group.value = null;
        group.partial = true;
        group.warnings.push("Vortages-Endstand für Monatszähler fehlt oder Zähler ist zurückgesprungen");
      } else {
        group.value -= before.value;
      }
    }
  }
  return groups;
}

function groupHistorySeries(events, source, id, bounds, timeZone, now, states) {
  const buckets = new Map();
  const unit = states?.[id]?.attributes?.unit_of_measurement;
  const energyFactor = source.kind === "energy" ? unitFactor("energy", unit) : 1;
  if (energyFactor === null) return new Map();

  for (const event of events ?? []) {
    const raw = event.s ?? event.state, number = typeof raw === "number" ? raw : numericState(raw);
    const timestamp = finite(event.lu) ? event.lu * 1000 : Date.parse(event.last_updated ?? event.last_changed ?? "");
    if (!finite(number) || number < 0 || !Number.isFinite(timestamp) || timestamp >= Math.min(bounds.end, now)) continue;
    const hour = Math.floor(timestamp / 3600000) * 3600000;
    const value = number * energyFactor;
    const old = buckets.get(hour);
    if (source.kind === "energy" || !old || value >= old.state) buckets.set(hour, { start: hour, end: hour + 3600000, state: value, max: value });
  }
  const groups = groupSeries([...buckets.values()], source, { statistic_id: id, has_sum: false, has_mean: true }, bounds, timeZone, now, states);
  for (const group of groups.values()) { group.partial = true; group.method = "history"; }
  return groups;
}

function createMonthModel(config, statistics, metadata, states, month, timeZone, now = Date.now(), history = {}) {
  const bounds = monthBounds(month, timeZone);
  const today = zonedParts(now, timeZone);
  const metaMap = new Map(metadata.map(meta => [meta.statistic_id, meta]));
  const rows = Array.from({ length: bounds.days }, (_, i) => {
    const day = i + 1, start = zonedMidnight(bounds.year, bounds.month, day, timeZone);
    const next = new Date(Date.UTC(bounds.year, bounds.month - 1, day + 1));
    const end = zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone);
    return {
      day, start, end,
      weekday: new Date(Date.UTC(bounds.year, bounds.month - 1, day)).getUTCDay(),
      future: start > now,
      today: bounds.year === today.year && bounds.month === today.month && day === today.day,
      cells: {},
    };
  });

  const diagnostics = [], totals = {};
  let any = false;

  for (const key of config.activeKeys) {
    const source = config.sources[key];
    if (source.kind === "taz") {
      const cells = source.hasDaily ? tazDayValues(source, statistics, history, states, month, timeZone, now) : new Map();
      const used = new Set(), methods = new Set();
      let partial = false;

      if (source.hasDaily) {
        for (const row of rows) {
          const cell = !row.future ? cells.get(row.day) : null;
          row.cells[key] = cell ?? { value: null, partial: !row.future, known: false };
          if (cell) { used.add(cell.sourceId); methods.add(cell.method); any ||= finite(cell.value); }
          if (!row.future && (!cell || cell.partial)) partial = true;
        }
      }

      const maz = mazMonthValue(source, statistics, history, states, month, timeZone, now);
      if (maz.sourceId) { used.add(maz.sourceId); methods.add(maz.method); any ||= finite(maz.value); }
      totals[key] = { ...maz, dayValuesPartial: partial, label: "MAZ" };

      const ids = [...new Set([...source.statistics, ...(source.month_statistics ?? []), source.daily, source.monthly].filter(Boolean))];
      diagnostics.push({
        key, label: source.label,
        available: ids.some(id => supportsStatistic(metaMap.get(id), "taz") || Boolean(states?.[id])),
        used: [...used], candidates: ids, methods: [...methods], warnings: [],
        sources: ids.map(id => ({
          id, exists: Boolean(states?.[id]), state: states?.[id]?.state ?? "Entität nicht vorhanden",
          unit: states?.[id]?.attributes?.unit_of_measurement ?? null,
          state_class: states?.[id]?.attributes?.state_class ?? null,
          has_sum: Boolean(metaMap.get(id)?.has_sum),
          has_mean: Boolean(metaMap.get(id)?.has_mean || Number(metaMap.get(id)?.mean_type) === 1),
          records: statistics[id]?.length ?? 0, history_records: history[id]?.length ?? 0,
        })),
      });
      continue;
    }

    const candidates = source.statistics.filter(id => supportsStatistic(metaMap.get(id), source.kind));
    const grouped = candidates.map(id => ({ id, days: groupSeries(statistics[id], source, metaMap.get(id), bounds, timeZone, now, states) }));
    if (source.kind !== "temperature") {
      for (const id of source.statistics) {
        if (history[id]?.length) grouped.push({ id, days: groupHistorySeries(history[id], source, id, bounds, timeZone, now, states) });
      }
    }

    let total = 0, found = false, partial = false, tempSum = 0, tempCount = 0;
    const used = new Set();

    for (const row of rows) {
      let best = null;
      for (const candidate of grouped) {
        const group = candidate.days.get(row.day);
        if (group && finite(group.value) && (!best || (best.partial && !group.partial) || (best.partial === group.partial && group.hours.size > best.hours.size))) best = group;
      }
      const expectedHours = Math.max(0, Math.floor((Math.min(row.end, now) - row.start) / 3600000));
      let cell = { value: best?.value ?? null, partial: Boolean(best && (best.partial || best.hours.size < expectedHours)), sourceId: best?.sourceId ?? null, history: best?.method === "history" };
      if (best) { used.add(best.sourceId); cell.last = best.last; }

      if (row.today) {
        const daily = source.daily ? states?.[source.daily] : null;
        const live = daily ? numericState(daily?.state) : null;
        const factor = daily ? unitFactor(source.kind, daily?.attributes?.unit_of_measurement) : null;
        const reset = daily ? Date.parse(daily?.attributes?.last_reset ?? "") : NaN;
        const completeDaily = !Number.isFinite(reset) ? source.kind === "energy" : reset <= row.start + 1000;
        const dailyFresh = !Number.isFinite(reset) || (reset >= row.start && reset <= now);
        const livePlausible = source.kind !== "duration" || live === null || factor === null || live * factor <= (Math.min(row.end, now) - row.start) / 3600000 + 1;

        if (daily && live !== null && live >= 0 && factor !== null && dailyFresh && livePlausible && (completeDaily || !best)) {
          cell = { value: live * factor, partial: !completeDaily, sourceId: source.daily, live: true };
          used.add(source.daily);
        } else if (best && source.kind !== "temperature") {
          const rawLatest = numericState(states?.[best.sourceId]?.state);
          const energyFactor = source.kind === "energy" ? unitFactor("energy", states?.[best.sourceId]?.attributes?.unit_of_measurement) : 1;
          const latest = rawLatest !== null && energyFactor !== null ? rawLatest * energyFactor : null;
          const prev = best.lastAbsolute ?? best.last?.state;
          const delta = latest !== null && finite(prev) ? (latest - prev) * best.factor : null;
          if (finite(delta) && delta >= 0 && (source.kind !== "duration" || cell.value + delta <= (Math.min(row.end, now) - row.start) / 3600000 + 1)) cell.value += delta;
        }
      }

      if (source.kind === "duration" && finite(cell.value) && cell.value > (Math.min(row.end, now) - row.start) / 3600000 + 1) {
        cell.value = null; cell.partial = true; cell.warning = "Unplausible Tageslaufzeit verworfen";
      }
      if (key === "defrost" && finite(cell.value)) cell.value *= config.defrost_factor;

      if (!row.future) {
        if (!finite(cell.value)) partial = true;
        else { found = true; any = true; total += cell.value; partial ||= cell.partial; }
      }
      if (source.kind === "temperature" && best) { tempSum += best.tempSum; tempCount += best.tempCount; }
      row.cells[key] = cell;
    }

    totals[key] = { value: source.kind === "temperature" ? (tempCount ? tempSum / tempCount : null) : found ? total : null, partial, count: tempCount };
    diagnostics.push({
      key, label: source.label, available: candidates.length > 0, used: [...used], candidates: source.statistics,
      methods: [...new Set(grouped.flatMap(candidate => [...candidate.days.values()].map(group => group.method)))],
      warnings: [...new Set(grouped.flatMap(candidate => [...candidate.days.values()].flatMap(group => group.warnings)))],
      sources: source.statistics.map(id => ({
        id, exists: Boolean(states?.[id]), state: states?.[id]?.state ?? "Entität nicht vorhanden",
        unit: states?.[id]?.attributes?.unit_of_measurement ?? null,
        state_class: states?.[id]?.attributes?.state_class ?? null,
        has_sum: Boolean(metaMap.get(id)?.has_sum),
        has_mean: Boolean(metaMap.get(id)?.has_mean || Number(metaMap.get(id)?.mean_type) === 1),
        records: statistics[id]?.length ?? 0, history_records: history[id]?.length ?? 0,
      })),
    });
  }

  if (config.sources.runtime_per_start) {
    const hasRt = Boolean(config.sources.runtime) && Boolean(config.sources.starts);
    for (const row of rows) {
      if (hasRt) {
        const runtime = row.cells.runtime, starts = row.cells.starts;
        const effectiveStarts = (finite(runtime.value) && runtime.value > 0 && finite(starts.value) && starts.value === 0) ? 1 : starts.value;
        row.cells.runtime_per_start = {
          value: !row.future && finite(runtime.value) && finite(effectiveStarts) && effectiveStarts > 0 ? runtime.value / effectiveStarts : null,
          partial: runtime.partial || starts.partial,
        };
      } else {
        row.cells.runtime_per_start = { value: null, partial: false };
      }
    }

    const ratioSource = config.sources.runtime_per_start.daily;
    const ratioState = ratioSource ? states?.[ratioSource] : null;
    const rawRatio = ratioState ? numericState(ratioState?.state) : null;
    const ratioUnit = ratioState?.attributes?.unit_of_measurement ?? "min";
    const ratioFactor = ({ min: 1 / 60, m: 1 / 60, Minuten: 1 / 60, "min/Start": 1 / 60, "min/start": 1 / 60, h: 1, "h/Start": 1, "h/start": 1, s: 1 / 3600, "s/Start": 1 / 3600, "s/start": 1 / 3600 })[ratioUnit] ?? null;
    const currentMonth = month === monthKey(today);
    const liveRatio = currentMonth && rawRatio !== null && rawRatio >= 0 && ratioFactor !== null ? rawRatio * ratioFactor : null;
    const effectiveTotalStarts = hasRt && finite(totals.runtime.value) && totals.runtime.value > 0 && finite(totals.starts.value) && totals.starts.value === 0 ? 1 : totals.starts?.value;
    const calculatedRatio = hasRt && finite(totals.runtime.value) && finite(effectiveTotalStarts) && effectiveTotalStarts > 0 ? totals.runtime.value / effectiveTotalStarts : null;

    totals.runtime_per_start = {
      value: liveRatio ?? calculatedRatio,
      partial: liveRatio === null && hasRt && (totals.runtime.partial || totals.starts.partial),
      sourceId: liveRatio !== null ? ratioSource : null,
    };

    diagnostics.push({
      key: "runtime_per_start", label: config.sources.runtime_per_start.label,
      available: liveRatio !== null || calculatedRatio !== null,
      used: liveRatio !== null ? [ratioSource] : [...new Set([...(diagnostics.find(d => d.key === "runtime")?.used ?? []), ...(diagnostics.find(d => d.key === "starts")?.used ?? [])])],
      candidates: ratioSource ? [ratioSource] : [],
      methods: [liveRatio !== null ? "Aktueller Originalsensor, nach Stunden umgerechnet" : "Gesamtlaufzeit / Gesamtstarts des gewählten Monats"],
      warnings: [],
      sources: ratioSource ? [{ id: ratioSource, exists: Boolean(ratioState), state: ratioState?.state ?? "Entität nicht vorhanden", unit: ratioState?.attributes?.unit_of_measurement ?? null, state_class: ratioState?.attributes?.state_class ?? null, has_sum: false, has_mean: false, records: 0, history_records: 0 }] : [],
    });
    any ||= finite(totals.runtime_per_start.value);
  }

  const hasBothHeat = Boolean(config.sources.heating) && Boolean(config.sources.hot_water);
  const heatSum = hasBothHeat && finite(totals.heating.value) && finite(totals.hot_water.value) ? totals.heating.value + totals.hot_water.value : null;
  const environment = config.energy_type === "environment" ? heatSum : null;
  const generatedHeat = config.energy_type === "environment"
    ? (environment !== null && config.sources.electricity && finite(totals.electricity.value) ? environment + totals.electricity.value : null)
    : heatSum;

  return {
    month, bounds, rows, totals, environment, generatedHeat,
    environmentPartial: hasBothHeat && (totals.heating.partial || totals.hot_water.partial),
    diagnostics, any,
    incomplete: config.activeTableKeys.some(key => totals[key]?.partial || totals[key]?.dayValuesPartial),
    usesHistory: rows.some(row => config.activeTableKeys.some(key => row.cells[key]?.history)),
    now, timeZone,
  };
}

const CSS = `
:host{
  display:block;
  color-scheme:light;
  --wp-card-bg:#ffffff;
  --wp-outer-bg:#eef2f5;
  --wp-surface:#f6f8fa;
  --wp-th-bg:#eff4f7;
  --wp-weekend-bg:#f7f9fb;
  --wp-text:#263440;
  --wp-th-text:#476171;
  --wp-day-text:#536b79;
  --wp-muted:#6b7d87;
  --wp-label:#627581;
  --wp-unit:#81909a;
  --wp-eyebrow:#60808f;
  --wp-btn-bg:#ffffff;
  --wp-btn-text:#687d89;
  --wp-border:#dce3e8;
  --wp-line:#e1e8ed;
  --wp-head-line:#e7edf0;
  --wp-th-line:#dce6ec;
  --wp-row-line:#edf1f3;
  --wp-sunday-line:#dbe5eb;
  --wp-accent:#3299b5;
  --wp-today:#238da9;
  --wp-badge-bg:#eaf5f8;
  --wp-badge-fg:#3b697a;
  --wp-heat:#ae6c59;
  --wp-water:#388da4;
  --wp-zero:#98a6af;
  --wp-future:#a6b1b8;
  --wp-warn-bg:#fff5e8;
  --wp-warn-fg:#825e2f;
  --wp-partial:#937342;
  color:var(--wp-text);
  font-family:Arial,Helvetica,sans-serif;
}
:host([data-theme="dark"]){
  color-scheme:dark;
  --wp-card-bg:#1c2329;
  --wp-outer-bg:#11161a;
  --wp-surface:#242e36;
  --wp-th-bg:#242e36;
  --wp-weekend-bg:#202930;
  --wp-text:#e6eef3;
  --wp-th-text:#c4d3dd;
  --wp-day-text:#c4d3dd;
  --wp-muted:#8ea3b0;
  --wp-label:#9eb2bf;
  --wp-unit:#7d92a0;
  --wp-eyebrow:#7fa6b8;
  --wp-btn-bg:#242e36;
  --wp-btn-text:#c4d3dd;
  --wp-border:#2d3944;
  --wp-line:#34434f;
  --wp-head-line:#28343e;
  --wp-th-line:#34434f;
  --wp-row-line:#26323c;
  --wp-sunday-line:#34434f;
  --wp-accent:#3299b5;
  --wp-today:#4dc2e0;
  --wp-badge-bg:#1b3b46;
  --wp-badge-fg:#6bd0ea;
  --wp-heat:#e39a86;
  --wp-water:#6bc1d9;
  --wp-zero:#5e7280;
  --wp-future:#4a5b67;
  --wp-warn-bg:#332818;
  --wp-warn-fg:#e6b97a;
  --wp-partial:#d9ab6c;
}
*{box-sizing:border-box}
ha-card{background:var(--wp-card-bg);color:var(--wp-text);border:1px solid var(--wp-border);border-radius:16px;overflow:hidden}
button,input{font:inherit}
button{cursor:pointer;background:var(--wp-btn-bg);color:var(--wp-btn-text);border:1px solid var(--wp-line);border-radius:7px;padding:6px 9px;font-size:11px;line-height:1.3}
button:disabled{opacity:.4;cursor:default}
button:focus-visible,input:focus-visible{outline:2px solid var(--wp-accent);outline-offset:2px}
.main{color:#fff;background:var(--wp-accent);border-color:var(--wp-accent)}
.head{padding:16px 20px 14px;border-bottom:1px solid var(--wp-head-line)}
.eyebrow{font-size:10px;letter-spacing:1px;text-transform:uppercase;font-weight:600;color:var(--wp-eyebrow)}
.title{font-size:22px;font-weight:600;letter-spacing:-.5px;margin:5px 0}
.subtitle{font-size:11px;color:var(--wp-muted)}
.month-heading{margin-top:8px;font-weight:600;font-size:16px}
.nav{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:12px 20px 4px}
.arrow{font-size:21px;line-height:16px;min-width:28px}
.month-input{border:1px solid var(--wp-line);background:var(--wp-btn-bg);color:var(--wp-text);border-radius:6px;padding:5px 7px;font-size:13px;font-weight:600;min-width:140px}
.badge{background:var(--wp-badge-bg);color:var(--wp-badge-fg);border-radius:4px;padding:4px 7px;font-size:10px}
.nav-actions{margin-left:auto;display:flex;flex-wrap:wrap;gap:6px}
.kpis{display:grid;grid-template-columns:repeat(var(--kpi-cols,6),minmax(0,1fr));gap:8px;padding:10px 20px 14px}
.kpi{background:var(--wp-surface);border-radius:8px;padding:9px 10px;border-top:3px solid #80b6c6;min-width:0}
.k-label{font-size:10px;color:var(--wp-label);margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.k-value{font-size:clamp(15px,1.6vw,21px);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.k-unit{font-size:10px;color:var(--wp-unit);font-weight:400;margin-left:4px}
.table-wrap{overflow-x:auto;padding:0 14px 14px}
.wp-table{border-collapse:collapse;width:100%;table-layout:fixed;font-variant-numeric:tabular-nums}
.wp-table th{background:var(--wp-th-bg);color:var(--wp-th-text);font-weight:600;font-size:10px;text-align:right;padding:6px 4px;border-bottom:1px solid var(--wp-th-line);vertical-align:bottom;white-space:nowrap}
.wp-table th:first-child{text-align:left}
.group{display:block;color:var(--wp-unit);font-size:9px;font-weight:400;margin-bottom:2px}
.heat{color:var(--wp-heat)}
.water{color:var(--wp-water)}
.th-unit{display:block;margin-top:3px;font-size:9px;font-weight:400;color:var(--wp-unit)}
.wp-table td{font-size:11px;text-align:right;padding:3px 4px;height:21px;border-bottom:1px solid var(--wp-row-line);line-height:1.2;white-space:nowrap}
.wp-table td:first-child{text-align:left;font-weight:600;color:var(--wp-day-text)}
.dow{font-size:9px;color:var(--wp-unit);font-weight:400;margin-left:3px}
.weekend{background:var(--wp-weekend-bg)}
.sunday td{border-bottom-color:var(--wp-sunday-line)}
.future td{color:var(--wp-future)!important}
.today td:first-child{color:var(--wp-today)}
.zero,.missing{color:var(--wp-zero)}
.partial-note{color:var(--wp-partial)}
.error,.empty{margin:10px 20px 14px;padding:10px 12px;background:var(--wp-warn-bg);color:var(--wp-warn-fg);border-radius:6px;font-size:11px;line-height:1.5}
.loading{font-size:11px;padding:16px 20px;color:var(--wp-muted)}
.diagnostics{margin:0 20px 14px;font-size:10px;color:var(--wp-muted)}
.diagnostics summary{cursor:pointer}
.diagnostics ul{padding-left:16px;line-height:1.6}
.entity{overflow-wrap:anywhere;font-family:monospace}
dialog{border:0;border-radius:12px;padding:0;background:var(--wp-outer-bg);color:var(--wp-text);width:min(1200px,calc(100vw - 20px));max-width:none;max-height:calc(100vh - 20px);overflow:auto;box-shadow:0 10px 40px #0006}
dialog::backdrop{background:#0b1318a6}
.dialog-actions{display:flex;justify-content:flex-end;gap:7px;padding:9px 12px;background:var(--wp-outer-bg)}
.dialog-actions .dialog-info{margin-right:auto;font-size:10px;color:var(--wp-muted);align-self:center}
.report{background:var(--wp-card-bg);margin:0 12px 12px;border:1px solid var(--wp-border);border-radius:10px;overflow:hidden}
.report .head{padding-top:14px;padding-bottom:11px}
.report .kpis{padding-top:10px;padding-bottom:12px}
.report .wp-table td{height:19px;padding-top:2px;padding-bottom:2px}
.compact .wp-table td{height:18px;padding-top:2px;padding-bottom:2px}
.compact .head{padding:13px 18px}
.compact .kpis{padding-bottom:11px}
@media(max-width:700px){
  .head,.nav{padding-left:12px;padding-right:12px}
  .kpis{grid-template-columns:repeat(2,minmax(0,1fr));padding-left:12px;padding-right:12px}
  .table-wrap{padding-left:12px;padding-right:12px}
  .k-value{font-size:20px}
  .nav-actions{margin-left:0}
  .diagnostics{margin-left:12px;margin-right:12px}
  .dialog-actions{flex-wrap:wrap}
  .dialog-actions .dialog-info{width:100%}
  .report{margin:0 5px 5px}
}
`;

function titleMonth(month) {
  const [year, m] = month.split("-").map(Number);
  const name = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, m - 1, 15)));
  return name[0].toUpperCase() + name.slice(1);
}

function kpiGridCols(count) {
  if (count <= 0) return 1;
  if (count <= 6) return count;
  if (count <= 8) return 4;
  if (count <= 10) return 5;
  return 6;
}

function monthKpis(model, config) {
  const t = model.totals, s = config.sources;
  const isEnv = config.energy_type === "environment";
  const list = [];

  if (s.electricity) list.push(["Stromverbrauch", t.electricity.value, s.electricity.unit, s.electricity.decimals, t.electricity.partial, "#e5b15a"]);
  if (s.heating && s.hot_water) {
    if (isEnv) {
      list.push(["Umweltertrag gesamt", model.environment, "kWh", 2, model.environmentPartial, "#79ae93"]);
      if (s.electricity) list.push(["Erzeugte Wärme", model.generatedHeat, "kWh", 2, model.environmentPartial || t.electricity.partial, "#d79762"]);
    } else {
      list.push(["Erzeugte Wärme gesamt", model.generatedHeat, "kWh", 2, model.environmentPartial, "#d79762"]);
    }
  }
  if (s.heating) list.push([isEnv ? "Umweltertrag Heizen" : "Wärme Heizen", t.heating.value, s.heating.unit, s.heating.decimals, t.heating.partial, "#da927f"]);
  if (s.hot_water) list.push([isEnv ? "Umweltertrag WW" : "Wärme WW", t.hot_water.value, s.hot_water.unit, s.hot_water.decimals, t.hot_water.partial, "#80b6c6"]);
  if (s.temperature) list.push(["Ø Außentemperatur", t.temperature.value, s.temperature.unit, s.temperature.decimals, t.temperature.partial, "#80b6c6"]);
  if (s.taz_heating?.hasMonthly) list.push(["MAZ Heizen", t.taz_heating.value, "", s.taz_heating.decimals, t.taz_heating.partial, "#da927f"]);
  if (s.taz_hot_water?.hasMonthly) list.push(["MAZ Warmwasser", t.taz_hot_water.value, "", s.taz_hot_water.decimals, t.taz_hot_water.partial, "#80b6c6"]);
  if (s.runtime) list.push(["Kompressor-Laufzeit", t.runtime.value, s.runtime.unit, s.runtime.decimals, t.runtime.partial, "#a49ace"]);
  if (s.starts) list.push(["Kompressorstarts", t.starts.value, "Starts", s.starts.decimals, t.starts.partial, "#a49ace"]);
  if (s.heater) list.push([s.heater.label, t.heater.value, s.heater.unit, s.heater.decimals, t.heater.partial, "#d97b66"]);
  if (s.defrost) list.push([s.defrost.label, t.defrost.value, s.defrost.unit, s.defrost.decimals, t.defrost.partial, "#80b6c6"]);
  if (s.runtime_per_start) list.push([s.runtime_per_start.label, t.runtime_per_start.value, s.runtime_per_start.unit, s.runtime_per_start.decimals, t.runtime_per_start.partial, "#a49ace"]);

  return list;
}

function reportHtml(model, config, standalone = false) {
  const top = monthKpis(model, config);
  const cols = config.activeTableKeys;
  const widths = getColumnWidths(cols);
  const minWidth = Math.max(320, 74 + cols.length * 64);
  const weekdays = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const groupLabel = config.energy_type === "environment" ? "Umweltertrag" : "Wärme";

  const headHtml = standalone
    ? `<div class="head"><div class="eyebrow">Wärmepumpe · Betriebsstatistik</div><div class="title">${esc(config.title)}</div>${config.subtitle ? `<div class="subtitle">${esc(config.subtitle)}</div>` : ""}<div class="month-heading">${esc(titleMonth(model.month))}</div></div>`
    : "";

  const kpiHtml = top.length
    ? `<div class="kpis" style="--kpi-cols:${kpiGridCols(top.length)}">${top.map(([label, value, unit, dec, , color]) => `<div class="kpi" style="border-color:${color}"><div class="k-label">${esc(label)}</div><div class="k-value">${fmt(value, dec)}<span class="k-unit">${esc(unit)}</span></div></div>`).join("")}</div>`
    : "";

  const tableHtml = cols.length
    ? `<div class="table-wrap"><table class="wp-table" style="min-width:${minWidth}px" aria-label="Tagesstatistik ${esc(titleMonth(model.month))}"><colgroup>${widths.map(w => `<col style="width:${w.toFixed(2)}%">`).join("")}</colgroup>
      <thead><tr><th>Tag<span class="th-unit">${esc(titleMonth(model.month).split(" ")[0])}</span></th>${cols.map(key => {
        const s = config.sources[key];
        const cls = ["heating", "taz_heating", "flow_temp"].includes(key) ? "heat" : ["hot_water", "taz_hot_water", "return_temp"].includes(key) ? "water" : "";
        return `<th>${["heating", "hot_water"].includes(key) ? `<span class="group">${groupLabel}</span>` : ""}<span class="${cls}">${esc(s.label)}</span><span class="th-unit">${esc(s.unit)}</span></th>`;
      }).join("")}</tr></thead>
      <tbody>${model.rows.map(row => `<tr class="${row.weekday === 0 || row.weekday === 6 ? "weekend" : ""} ${row.weekday === 0 ? "sunday" : ""} ${row.future ? "future" : ""} ${row.today ? "today" : ""}"><td title="${row.future ? "Zukünftiger Tag" : row.today ? "Heute · laufender Tag" : ""}">${String(row.day).padStart(2, "0")}<span class="dow">${weekdays[row.weekday]}${row.today ? " ·" : ""}</span></td>${cols.map(key => {
        const c = row.cells[key] ?? { value: null };
        return `<td class="${!finite(c.value) ? "missing" : c.value === 0 ? "zero" : ""}">${fmt(c.value, config.sources[key].decimals)}</td>`;
      }).join("")}</tr>`).join("")}</tbody></table></div>`
    : "";

  return `${headHtml}${kpiHtml}${tableHtml}`;
}

class WpMonatsuebersichtCard extends (globalThis.HTMLElement ?? class {}) {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._loadToken = 0;
    this._metadata = [];
    this._statistics = {};
    this._history = {};
    this._cache = new Map();
    this._loading = false;
    this._detailsOpen = false;
    this._lastDark = null;
  }

  static getConfigElement() { return document.createElement("wp-monatsuebersicht-card-editor"); }
  static getStubConfig() {
    return {
      type: "custom:wp-monatsuebersicht-card",
      title: "WP Monatsübersicht",
      subtitle: "Tageswerte und Monatsbilanz",
      theme: "auto",
      energy_type: "environment",
      entities: {},
    };
  }

  _isDark() {
    const mode = this._config?.theme ?? "auto";
    if (mode === "dark") return true;
    if (mode === "light") return false;
    if (typeof this._hass?.themes?.darkMode === "boolean") return this._hass.themes.darkMode;
    return Boolean(globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
  }

  _applyTheme() {
    const dark = this._isDark();
    this.setAttribute("data-theme", dark ? "dark" : "light");
    this._lastDark = dark;
  }

  setConfig(config) {
    this._config = normaliseConfig(config);
    this._cache.clear();
    this._month = config.month ?? null;
    if (this._month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(this._month)) throw new Error("month muss JJJJ-MM entsprechen.");
    this._loadToken++;
    this._model = null;
    this._metadata = [];
    this._applyTheme();
    if (this.isConnected) this._startTimer();
    if (this._hass) { this._setInitialMonth(); this._render(); void this._load(true); }
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this._config) return;
    const dark = this._isDark();
    if (dark !== this._lastDark) this._applyTheme();
    this._setInitialMonth();
    if (first) { this._render(); void this._load(true); }
    else if (this._model && this._month === monthKey(zonedParts(Date.now(), this._tz()))) this._updateLive();
  }
  get hass() { return this._hass; }

  _tz() { return this._config?.time_zone ?? this._hass?.config?.time_zone ?? "Europe/Berlin"; }
  _setInitialMonth() { if (!this._month) this._month = monthKey(zonedParts(Date.now(), this._tz())); }
  connectedCallback() { this._applyTheme(); this._startTimer(); if (this._hass && this._config && !this._model && !this._loading) void this._load(true); }
  disconnectedCallback() { clearInterval(this._timer); this._loadToken++; this._loading = false; }

  _startTimer() {
    clearInterval(this._timer);
    this._timer = setInterval(() => {
      if (this._hass && this._config && !document.hidden && !this.shadowRoot.querySelector("dialog[open]")) void this._load(true);
    }, Math.max(60, Number(this._config?.refresh_seconds) || 300) * 1000);
  }

  getCardSize() { return this._config?.compact ? 13 : 15; }
  getGridOptions() { return { columns: 24, min_columns: 12, rows: "auto" }; }

  async _load(force = false) {
    if (!this._hass || !this._config || (this._loading && !force)) return;
    const token = ++this._loadToken, month = this._month, tz = this._tz(), now = Date.now();
    this._error = null;

    if (!this._config.activeKeys.length && !this._config.sources.runtime_per_start) {
      this._loading = false;
      this._model = null;
      this._render();
      return;
    }

    this._loading = true;
    if (!this._model) this._render();

    try {
      const statistic_ids = [...new Set(this._config.activeKeys.flatMap(key => {
        const s = this._config.sources[key];
        return [...s.statistics, ...(s.kind === "taz" ? [s.daily, s.monthly, ...(s.month_statistics ?? [])] : [])].filter(Boolean);
      }))];

      let metadata = this._metadata;
      if ((!metadata.length || force) && statistic_ids.length) {
        try { metadata = await this._hass.callWS({ type: "recorder/get_statistics_metadata", statistic_ids }); }
        catch (error) {
          if (["unknown_command", "unknown_type"].includes(error?.code)) metadata = await this._hass.callWS({ type: "recorder/list_statistic_ids" });
          else throw error;
        }
      }

      const bounds = monthBounds(month, tz);
      const ids = [...new Set(this._config.activeKeys.flatMap(key => {
        const s = this._config.sources[key];
        const allIds = [...s.statistics, ...(s.month_statistics ?? []), ...(s.kind === "taz" && s.monthly ? [s.monthly] : [])];
        return allIds.filter(id => supportsStatistic(metadata.find(m => m.statistic_id === id), s.kind));
      }))];

      let statistics = {}, history = {}, historyError = null;
      const cached = this._cache.get(month + tz);
      if (!force && cached && now - cached.at < 300000) {
        statistics = cached.statistics; history = cached.history ?? {}; historyError = cached.historyError ?? null;
      } else if (ids.length) {
        statistics = await this._hass.callWS({
          type: "recorder/statistics_during_period",
          start_time: new Date(bounds.start - 86400000).toISOString(),
          end_time: new Date(Math.min(bounds.end + 86400000, now)).toISOString(),
          statistic_ids: ids, period: "hour", types: ["change", "mean", "state", "max"],
          units: { energy: "kWh", temperature: "°C" },
        });
      }

      if (!cached || force || now - cached.at >= 300000) {
        const initial = createMonthModel(this._config, statistics, metadata, this._hass.states, month, tz, now);
        const historyIds = [...new Set(this._config.activeKeys
          .filter(key => this._config.sources[key].kind !== "temperature" && (initial.totals[key]?.partial || initial.totals[key]?.dayValuesPartial))
          .flatMap(key => {
            const s = this._config.sources[key];
            if (s.kind === "taz") {
              return [s.daily, ...(month !== monthKey(zonedParts(now, tz)) && initial.totals[key].value === null ? [s.monthly] : [])].filter(Boolean);
            }
            return s.statistics;
          })
          .filter(id => this._hass.states[id]))];

        if (historyIds.length) {
          try {
            history = await this._hass.callWS({
              type: "history/history_during_period",
              start_time: new Date(bounds.start - 86400000).toISOString(),
              end_time: new Date(Math.min(bounds.end, now)).toISOString(),
              entity_ids: historyIds, include_start_time_state: true,
              significant_changes_only: false, minimal_response: true, no_attributes: true,
            });
          } catch (error) {
            historyError = error?.message ?? error?.code ?? String(error);
          }
        }
      }

      if (token !== this._loadToken || month !== this._month) return;
      this._metadata = metadata;
      this._statistics = statistics;
      this._history = history;
      this._historyError = historyError;
      this._cache.set(month + tz, { statistics, history, historyError, at: now });
      if (this._cache.size > 24) this._cache.delete(this._cache.keys().next().value);
      this._model = createMonthModel(this._config, statistics, metadata, this._hass.states, month, tz, now, history);
      this._loading = false;
      this._render();
    } catch (error) {
      if (token !== this._loadToken) return;
      this._loading = false;
      this._error = `Statistik konnte nicht geladen werden: ${error?.message ?? error?.code ?? String(error)}`;
      this._render();
    }
  }

  _updateLive() {
    const ids = [...new Set(this._config.activeKeys.flatMap(key => {
      const s = this._config.sources[key];
      return [s.daily, s.monthly, ...s.statistics, ...(s.month_statistics ?? [])];
    }).filter(Boolean))];
    if (this._config.sources.runtime_per_start?.daily) ids.push(this._config.sources.runtime_per_start.daily);

    const signature = ids.map(id => `${id}:${this._hass.states[id]?.state}:${this._hass.states[id]?.attributes?.unit_of_measurement}:${this._hass.states[id]?.attributes?.last_reset ?? ""}`).join("|");
    if (signature === this._liveSignature) return;
    this._liveSignature = signature;
    this._model = createMonthModel(this._config, this._statistics, this._metadata, this._hass.states, this._month, this._tz(), Date.now(), this._history);
    const report = this.shadowRoot.querySelector(".content");
    if (report) report.innerHTML = reportHtml(this._model, this._config);
  }

  _render() {
    if (!this._config || !this._month) return;
    this._applyTheme();
    const current = monthKey(zonedParts(Date.now(), this._tz()));
    const hasEntities = this._config.activeKeys.length > 0 || Boolean(this._config.sources.runtime_per_start);
    const canScreenshot = Boolean(this._model) && !this._error && hasEntities;

    this.shadowRoot.innerHTML = `<style>${CSS}</style><ha-card class="${this._config.compact ? "compact" : ""}">
      <div class="head">
        <div class="eyebrow">Wärmepumpe · Betriebsstatistik</div>
        <div class="title">${esc(this._config.title)}</div>
        ${this._config.subtitle ? `<div class="subtitle">${esc(this._config.subtitle)}</div>` : ""}
      </div>
      ${hasEntities ? `<div class="nav">
        <button class="arrow" data-action="previous" aria-label="Vorheriger Monat" ${this._month <= this._config.archive_start ? "disabled" : ""}>‹</button>
        <input class="month-input" type="month" aria-label="Monat auswählen" min="${esc(this._config.archive_start)}" max="${current}" value="${this._month}">
        <button class="arrow" data-action="next" aria-label="Nächster Monat" ${this._month >= current ? "disabled" : ""}>›</button>
        <span class="badge">${this._month === current ? "Aktuell" : "Archiv"}</span>
        <div class="nav-actions">
          <button data-action="current">Aktueller Monat</button>
          <button class="main" data-action="screenshot" ${canScreenshot ? "" : "disabled"}>Screenshot-Ansicht</button>
          <button data-action="refresh" aria-label="Statistiken aktualisieren">↻</button>
        </div>
      </div>` : ""}
      ${this._error ? `<div class="error" role="alert">${esc(this._error)}</div>` : ""}
      ${!hasEntities ? `<div class="empty">Noch keine Sensoren konfiguriert. Öffne den Karten-Editor (Stift-Symbol) oder trage deine Sensoren im YAML unter <code>entities:</code> ein. Leere Felder werden automatisch ausgeblendet.</div>` : ""}
      ${hasEntities && this._loading && !this._model ? '<div class="loading" role="status">Monatsstatistik wird geladen …</div>' : ""}
      <div class="content">${this._model ? reportHtml(this._model, this._config) : ""}</div>
      ${hasEntities && this._model && !this._model.any ? '<div class="empty">Für diesen Monat sind noch keine passenden Langzeitstatistiken vorhanden. Stelle sicher, dass die gewählten Sensoren eine passende <code>state_class</code> besitzen.</div>' : ""}
      ${this._model ? `<details class="diagnostics" ${this._detailsOpen ? "open" : ""}><summary>Datenquellen &amp; Hinweise</summary><ul>${this._model.diagnostics.map(item => `<li><strong>${esc(item.label)}:</strong> ${item.used.length ? item.used.map(id => `<span class="entity">${esc(id)}</span>`).join(", ") : "Noch keine passenden Daten"}${!item.available ? " · Statistik fehlt oder hat nicht die erforderliche Klasse" : ""}</li>`).join("")}<li>Versionsstand ${VERSION}.</li></ul></details>` : ""}
    </ha-card>`;

    const details = this.shadowRoot.querySelector("details");
    if (details && this._model) {
      const checks = this._model.diagnostics.map(item => `<li><strong>${esc(item.label)}</strong>${item.warnings.length ? `<br><span class="partial-note">${esc(item.warnings.join("; "))}</span>` : ""}${item.sources.map(source => `<br><span class="entity">${esc(source.id)}</span>: ${esc(source.state)} ${esc(source.unit ?? "")} · Klasse: ${esc(source.state_class ?? "fehlt")} · Statistik: ${source.has_sum ? "Zuwachs" : source.has_mean ? "Messwert" : "fehlt"} · ${source.records} Statistikwerte / ${source.history_records} Verlaufswerte`).join("")}</li>`).join("");
      details.insertAdjacentHTML("beforeend", `<ul>${checks}</ul>${this._historyError ? `<p>Verlauf: ${esc(this._historyError)}</p>` : ""}<button data-action="diagnose">Diagnose herunterladen</button>`);
    }

    this.shadowRoot.querySelectorAll("[data-action]").forEach(button => button.addEventListener("click", () => this._action(button.dataset.action)));
    this.shadowRoot.querySelector("input[type=month]")?.addEventListener("change", event => this._selectMonth(event.target.value));
    this.shadowRoot.querySelector("details")?.addEventListener("toggle", event => { this._detailsOpen = event.target.open; });
  }

  _action(action) {
    if (action === "previous" || action === "next") {
      const [year, month] = this._month.split("-").map(Number);
      const d = new Date(Date.UTC(year, month - 1 + (action === "next" ? 1 : -1), 1));
      this._selectMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
    } else if (action === "current") this._selectMonth(monthKey(zonedParts(Date.now(), this._tz())));
    else if (action === "refresh") void this._load(true);
    else if (action === "screenshot") this._openScreenshot();
    else if (action === "diagnose") this._downloadDiagnosis();
  }

  _downloadDiagnosis() {
    if (!this._model) return;
    const lines = [`WP Monatsübersicht ${VERSION}`, `Monat: ${this._month}`, `Zeitzone: ${this._tz()}`, `Verlaufsabruf: ${this._historyError ?? "OK"}`, ""];
    for (const item of this._model.diagnostics) {
      lines.push(item.label, `Genutzt: ${item.used.join(", ") || "keine Daten"}`, `Auswertung: ${item.methods.join(", ") || "keine"}`);
      for (const s of item.sources) lines.push(`  ${s.id}`, `    Zustand: ${s.state}; Einheit: ${s.unit ?? "fehlt"}; state_class: ${s.state_class ?? "fehlt"}`, `    has_sum=${s.has_sum}; has_mean=${s.has_mean}; Statistikwerte=${s.records}; Verlaufswerte=${s.history_records}`);
      for (const warning of item.warnings) lines.push("  Hinweis: " + warning);
      lines.push("");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = `WP-Monatsuebersicht-Diagnose-${this._month}.txt`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  _selectMonth(month) {
    const current = monthKey(zonedParts(Date.now(), this._tz()));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < this._config.archive_start || month > current) { this._render(); return; }
    this._month = month; this._model = null; this._error = null; this._loading = false;
    this._render(); void this._load();
  }

  _openScreenshot() {
    if (!this._model) return;
    const frozenModel = this._model;
    const dark = this._isDark();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "WP-Monatsübersicht für Screenshot");
    dialog.innerHTML = `<div class="dialog-actions"><span class="dialog-info">${esc(titleMonth(frozenModel.month))} · Für einen vollständigen Screenshot „PNG speichern“ wählen.</span><button class="main" data-save>PNG speichern</button><button data-close>Schließen</button></div><div class="report">${reportHtml(frozenModel, this._config, true)}</div>`;
    this.shadowRoot.append(dialog);
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    dialog.querySelector("[data-save]").addEventListener("click", async event => {
      const button = event.currentTarget; button.disabled = true;
      try { await downloadPng(frozenModel, this._config, dark); }
      catch (error) { button.textContent = "Export fehlgeschlagen"; console.error("WP Monatsübersicht: PNG-Export", error); }
      finally { button.disabled = false; }
    });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  }
}

/* Visueller Konfigurations-Editor für das Home Assistant Dashboard */
class WpMonatsuebersichtCardEditor extends (globalThis.HTMLElement ?? class {}) {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._schema = [
      {
        type: "expandable", title: "Allgemein", expanded: true,
        schema: [
          { name: "title", selector: { text: {} } },
          { name: "subtitle", selector: { text: {} } },
          {
            name: "theme",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "auto", label: "Automatisch (Home Assistant Theme)" },
                  { value: "light", label: "Hell" },
                  { value: "dark", label: "Dunkel" },
                ],
              },
            },
          },
          {
            name: "energy_type",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "environment", label: "Umweltertrag (addiert Strom für erzeugte Wärme)" },
                  { value: "heat", label: "Erzeugte Wärme / Wärmemengenzähler" },
                ],
              },
            },
          },
          { name: "archive_start", selector: { text: {} } },
          { name: "compact", selector: { boolean: {} } },
        ],
      },
      {
        type: "expandable", title: "Energie & Arbeitszahlen (leer = ausgeblendet)", expanded: true,
        schema: [
          { name: "ent_electricity", selector: { entity: { domain: "sensor" } } },
          { name: "ent_heating", selector: { entity: { domain: "sensor" } } },
          { name: "ent_hot_water", selector: { entity: { domain: "sensor" } } },
          { name: "ent_taz_heating", selector: { entity: { domain: "sensor" } } },
          { name: "ent_maz_heating", selector: { entity: { domain: "sensor" } } },
          { name: "ent_taz_hot_water", selector: { entity: { domain: "sensor" } } },
          { name: "ent_maz_hot_water", selector: { entity: { domain: "sensor" } } },
        ],
      },
      {
        type: "expandable", title: "Kompressor, Heizstab & Abtauen (leer = ausgeblendet)",
        schema: [
          { name: "ent_runtime", selector: { entity: { domain: "sensor" } } },
          { name: "ent_starts", selector: { entity: { domain: "sensor" } } },
          { name: "ent_runtime_per_start", selector: { entity: { domain: "sensor" } } },
          { name: "ent_heater", selector: { entity: { domain: "sensor" } } },
          { name: "ent_defrost", selector: { entity: { domain: "sensor" } } },
          { name: "defrost_factor", selector: { number: { min: 0.1, max: 10, step: 0.1, mode: "box" } } },
        ],
      },
      {
        type: "expandable", title: "Temperaturen (leer = ausgeblendet)",
        schema: [
          { name: "ent_flow_temp", selector: { entity: { domain: "sensor" } } },
          { name: "ent_return_temp", selector: { entity: { domain: "sensor" } } },
          { name: "ent_temperature", selector: { entity: { domain: "sensor" } } },
        ],
      },
    ];
    this._labels = {
      title: "Titel",
      subtitle: "Untertitel (optional)",
      theme: "Design / Farbschema",
      energy_type: "Art der Wärme-Sensoren",
      archive_start: "Archiv-Start (JJJJ-MM)",
      compact: "Kompakte Ansicht",
      defrost_factor: "Abtau-Faktor (Standard: 1)",
      ent_electricity: "Stromverbrauch (kWh)",
      ent_heating: "Heizen (kWh)",
      ent_hot_water: "Warmwasser (kWh)",
      ent_taz_heating: "TAZ Heizen (Tages-Arbeitszahl)",
      ent_maz_heating: "MAZ Heizen (Monats-Arbeitszahl)",
      ent_taz_hot_water: "TAZ Warmwasser (Tages-Arbeitszahl)",
      ent_maz_hot_water: "MAZ Warmwasser (Monats-Arbeitszahl)",
      ent_runtime: "Kompressor-Laufzeit",
      ent_starts: "Kompressor-Starts",
      ent_runtime_per_start: "Ø Laufzeit pro Start (optional, sonst automatisch berechnet)",
      ent_heater: "Heizstab (Schaltungen / Zähler)",
      ent_defrost: "Abtauen / 4-Wege-Ventil",
      ent_flow_temp: "Vorlauftemperatur (°C)",
      ent_return_temp: "Rücklauftemperatur (°C)",
      ent_temperature: "Außentemperatur (°C)",
    };
  }

  setConfig(config) {
    this._config = { ...config };
    this._syncForm();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
    else this._render();
  }

  connectedCallback() { this._render(); }

  _firstEntity(entry) {
    if (typeof entry === "string") return entry;
    if (Array.isArray(entry)) return entry[0] ?? "";
    if (entry && typeof entry === "object") {
      if (typeof entry.daily === "string") return entry.daily;
      if (Array.isArray(entry.statistics)) return entry.statistics[0] ?? "";
      if (typeof entry.statistics === "string") return entry.statistics;
      if (typeof entry.entity === "string") return entry.entity;
    }
    return "";
  }

  _toFormData(cfg) {
    const e = cfg.entities ?? {};
    return {
      title: cfg.title ?? "WP Monatsübersicht",
      subtitle: cfg.subtitle ?? "",
      theme: cfg.theme ?? "auto",
      energy_type: cfg.energy_type ?? "environment",
      archive_start: cfg.archive_start ?? "2023-01",
      compact: Boolean(cfg.compact),
      defrost_factor: cfg.defrost_factor ?? 1,
      ent_electricity: this._firstEntity(e.electricity),
      ent_heating: this._firstEntity(e.heating),
      ent_hot_water: this._firstEntity(e.hot_water),
      ent_taz_heating: this._firstEntity(e.taz_heating),
      ent_maz_heating: typeof e.taz_heating === "object" && !Array.isArray(e.taz_heating) ? (e.taz_heating?.monthly ?? "") : "",
      ent_taz_hot_water: this._firstEntity(e.taz_hot_water),
      ent_maz_hot_water: typeof e.taz_hot_water === "object" && !Array.isArray(e.taz_hot_water) ? (e.taz_hot_water?.monthly ?? "") : "",
      ent_runtime: this._firstEntity(e.runtime),
      ent_starts: this._firstEntity(e.starts),
      ent_runtime_per_start: this._firstEntity(e.runtime_per_start),
      ent_heater: this._firstEntity(e.heater),
      ent_defrost: this._firstEntity(e.defrost),
      ent_flow_temp: this._firstEntity(e.flow_temp),
      ent_return_temp: this._firstEntity(e.return_temp),
      ent_temperature: this._firstEntity(e.temperature),
    };
  }

  _render() {
    if (this._form) { this._syncForm(); return; }
    this.shadowRoot.innerHTML = `<style>:host{display:block}.hint{font-size:12px;color:var(--secondary-text-color,#666);margin-bottom:12px;line-height:1.4}</style><div class="hint">Alle Felder sind optional. Nicht ausgefüllte Sensoren werden in der Karte, der Tabelle und im PNG-Export automatisch ausgeblendet.</div>`;
    this._form = document.createElement("ha-form");
    this._form.computeLabel = s => this._labels[s.name] ?? s.name;
    this._form.addEventListener("value-changed", ev => this._onChanged(ev.detail.value));
    this.shadowRoot.append(this._form);
    this._syncForm();
  }

  _syncForm() {
    if (!this._form) return;
    if (this._hass) this._form.hass = this._hass;
    this._form.schema = this._schema;
    this._form.data = this._toFormData(this._config);
  }

  _onChanged(val) {
    const prev = this._toFormData(this._config);
    const next = { ...this._config, entities: { ...(this._config.entities ?? {}) } };

    next.title = val.title;
    if (val.subtitle?.trim()) next.subtitle = val.subtitle.trim(); else delete next.subtitle;
    if (val.theme && val.theme !== "auto") next.theme = val.theme; else delete next.theme;
    next.energy_type = val.energy_type || "environment";
    if (val.archive_start?.trim()) next.archive_start = val.archive_start.trim(); else delete next.archive_start;
    if (val.compact) next.compact = true; else delete next.compact;
    if (val.defrost_factor && Number(val.defrost_factor) !== 1) next.defrost_factor = Number(val.defrost_factor); else delete next.defrost_factor;

    const simpleKeys = ["electricity", "heating", "hot_water", "runtime", "starts", "runtime_per_start", "heater", "defrost", "flow_temp", "return_temp", "temperature"];
    for (const key of simpleKeys) {
      const f = `ent_${key}`;
      const cur = val[f] ?? "";
      if (cur !== prev[f]) {
        if (cur) next.entities[key] = cur;
        else delete next.entities[key];
      }
    }

    for (const [key, tazField, mazField] of [["taz_heating", "ent_taz_heating", "ent_maz_heating"], ["taz_hot_water", "ent_taz_hot_water", "ent_maz_hot_water"]]) {
      const curTaz = val[tazField] ?? "";
      const curMaz = val[mazField] ?? "";
      if (curTaz !== prev[tazField] || curMaz !== prev[mazField]) {
        const existing = (next.entities[key] && typeof next.entities[key] === "object" && !Array.isArray(next.entities[key])) ? { ...next.entities[key] } : {};
        if (curTaz) {
          existing.statistics = [curTaz];
          existing.daily = curTaz;
        } else {
          delete existing.statistics;
          delete existing.daily;
        }
        if (curMaz) existing.monthly = curMaz;
        else delete existing.monthly;

        if (!existing.statistics && !existing.daily && !existing.monthly && !existing.month_statistics?.length) {
          delete next.entities[key];
        } else if (existing.statistics?.length === 1 && !existing.monthly && !existing.month_statistics?.length) {
          next.entities[key] = existing.statistics[0];
        } else {
          next.entities[key] = existing;
        }
      }
    }

    this._config = next;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: next }, bubbles: true, composed: true }));
  }
}

async function downloadPng(model, config, dark = false) {
  const palette = dark ? {
    outer: "#11161a", card: "#1c2329", tile: "#242e36", header: "#242e36", weekend: "#202930",
    eyebrow: "#7fa6b8", text: "#e6eef3", muted: "#8ea3b0", label: "#9eb2bf", unit: "#7d92a0",
    thText: "#c4d3dd", dayText: "#c4d3dd", today: "#4dc2e0",
    heat: "#e39a86", water: "#6bc1d9", zero: "#5e7280",
    rowLine: "#26323c", sundayLine: "#34434f",
  } : {
    outer: "#eef2f5", card: "#ffffff", tile: "#f6f8fa", header: "#eff4f7", weekend: "#f7f9fb",
    eyebrow: "#60808f", text: "#263440", muted: "#6b7d87", label: "#627581", unit: "#81909a",
    thText: "#476171", dayText: "#536b79", today: "#238da9",
    heat: "#ae6c59", water: "#388da4", zero: "#98a6af",
    rowLine: "#edf1f3", sundayLine: "#dbe5eb",
  };

  const kpis = monthKpis(model, config);
  const cols = config.activeTableKeys;
  const kpiCols = kpiGridCols(kpis.length);
  const kpiRows = kpis.length ? Math.ceil(kpis.length / kpiCols) : 0;

  const width = 1200, pad = 22, rowHeight = 24, headerHeight = 60;
  const hasSubtitle = Boolean(config.subtitle?.trim());
  const monthY = hasSubtitle ? 107 : 84;
  const kpiStartY = monthY + 42;
  const tableTop = kpiRows ? kpiStartY + kpiRows * 82 + 12 : monthY + 42;
  const dayTop = tableTop + headerHeight;
  const tableBottom = cols.length ? dayTop + model.bounds.days * rowHeight : tableTop;
  const height = tableBottom + 30;

  const canvas = document.createElement("canvas");
  canvas.width = width * 2; canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas wird nicht unterstützt.");
  ctx.scale(2, 2);

  const rect = (x, y, w, h, color, radius = 0) => { ctx.fillStyle = color; ctx.beginPath(); if (radius) ctx.roundRect(x, y, w, h, radius); else ctx.rect(x, y, w, h); ctx.fill(); };
  const text = (x, y, value, size = 13, color = palette.text, bold = false, align = "left") => { ctx.font = `${bold ? "600" : "400"} ${size}px Arial, Helvetica, sans-serif`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "top"; ctx.fillText(value, x, y); };
  const line = (y, color = palette.rowLine, w = 1) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(width - pad, y); ctx.stroke(); };

  rect(0, 0, width, height, palette.outer);
  rect(10, 10, width - 20, height - 20, palette.card, 14);
  text(pad, 26, "WÄRMEPUMPE · BETRIEBSSTATISTIK", 10, palette.eyebrow, true);
  text(pad, 46, config.title, 22, palette.text, true);
  if (hasSubtitle) text(pad, 82, config.subtitle, 11, palette.muted);
  text(pad, monthY, titleMonth(model.month), 18, palette.text, true);

  if (kpis.length) {
    const gap = 10;
    const tileWidth = (width - pad * 2 - gap * (kpiCols - 1)) / kpiCols;
    kpis.forEach(([label, v, unit, dec, , color], i) => {
      const x = pad + (i % kpiCols) * (tileWidth + gap), y = kpiStartY + Math.floor(i / kpiCols) * 82;
      rect(x, y, tileWidth, 72, palette.tile, 8);
      rect(x + 6, y, tileWidth - 12, 3, color);
      text(x + 12, y + 12, label, 11, palette.label);
      const numeric = fmt(v, dec);
      text(x + 12, y + 34, numeric, 21, palette.text, true);
      ctx.font = "600 21px Arial, Helvetica, sans-serif";
      text(x + 16 + ctx.measureText(numeric).width, y + 43, unit, 10, palette.unit);
    });
  }

  if (cols.length) {
    const percentages = getColumnWidths(cols), edges = [pad];
    percentages.forEach(percent => edges.push(edges.at(-1) + (width - 2 * pad) * percent / 100));
    rect(pad, tableTop, width - pad * 2, headerHeight, palette.header);
    text(edges[0] + 8, tableTop + 20, "Tag", 11, palette.thText, true);
    text(edges[0] + 8, tableTop + 38, titleMonth(model.month).split(" ")[0], 9, palette.unit);

    const groupLabel = config.energy_type === "environment" ? "Umweltertrag" : "Wärme";
    cols.forEach((key, i) => {
      const source = config.sources[key], x = edges[i + 2] - 8;
      if (["heating", "hot_water"].includes(key)) text(x, tableTop + 6, groupLabel, 9, palette.unit, false, "right");
      const color = ["heating", "taz_heating", "flow_temp"].includes(key) ? palette.heat : ["hot_water", "taz_hot_water", "return_temp"].includes(key) ? palette.water : palette.thText;
      text(x, tableTop + 20, source.label, key === "runtime_per_start" ? 9 : 11, color, true, "right");
      text(x, tableTop + 38, source.unit, 9, palette.unit, false, "right");
    });

    const weekdays = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
    model.rows.forEach((row, i) => {
      const y = dayTop + i * rowHeight;
      if ([0, 6].includes(row.weekday)) rect(pad, y, width - pad * 2, rowHeight, palette.weekend);
      line(y + rowHeight, row.weekday === 0 ? palette.sundayLine : palette.rowLine);
      text(pad + 8, y + 5, String(row.day).padStart(2, "0"), 12, row.today ? palette.today : palette.dayText, true);
      text(pad + 32, y + 6, weekdays[row.weekday] + (row.today ? " ·" : ""), 9, palette.unit);
      cols.forEach((key, ci) => {
        const c = row.cells[key] ?? { value: null };
        text(edges[ci + 2] - 8, y + 5, fmt(c.value, config.sources[key].decimals), 12, row.future || !finite(c.value) || c.value === 0 ? palette.zero : palette.text, false, "right");
      });
    });
  }

  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG konnte nicht erzeugt werden.");
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = `WP-Monatsuebersicht-${model.month}${dark ? "-dark" : ""}.png`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

if (globalThis.customElements) {
  if (!customElements.get("wp-monatsuebersicht-card")) customElements.define("wp-monatsuebersicht-card", WpMonatsuebersichtCard);
  if (!customElements.get("wp-monatsuebersicht-card-editor")) customElements.define("wp-monatsuebersicht-card-editor", WpMonatsuebersichtCardEditor);
}
if (globalThis.window) {
  window.customCards = window.customCards || [];
  if (!window.customCards.some(card => card.type === "wp-monatsuebersicht-card")) {
    window.customCards.push({
      type: "wp-monatsuebersicht-card",
      name: "WP Monatsübersicht",
      description: "Flexible Tages- & Monatsbilanz für Wärmepumpen mit Hell-/Dunkel-Design, Archiv und PNG-Export",
      preview: false,
    });
  }
  console.info(`WP Monatsübersicht ${VERSION} geladen · custom:wp-monatsuebersicht-card`);
}

export {
  monthKpis, mazMonthValue, decodeTazArchive, tazDayValues, groupHistorySeries,
  energyPeriod, normaliseConfig, zonedParts, zonedMidnight, monthBounds,
  unitFactor, groupSeries, createMonthModel, reportHtml, supportsStatistic,
  downloadPng, WpMonatsuebersichtCard, WpMonatsuebersichtCardEditor,
};
