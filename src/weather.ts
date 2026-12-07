import { readFile } from "node:fs/promises";
import { ApiError } from "./errors.ts";
import { instant, isObject, num, text } from "./validate.ts";
import type { Venue } from "./types.ts";

export interface Weather {
  temperature: { value: number; unit: string };
  wind: { value: number; unit: string };
  fetchedAt: string;
  stale: boolean;
  source: { name: string; url: string; license: string; licenseUrl: string };
}

const TTL = 15 * 60 * 1000;
const TIMEOUT = 2000;

export function normalize(raw: unknown, fetchedAt: string): Weather {
  const current = isObject(raw) && isObject(raw.current) ? raw.current : {};
  const units = isObject(raw) && isObject(raw.current_units) ? raw.current_units : {};
  const temperature = num(current.temperature_2m);
  const wind = num(current.wind_speed_10m);
  const temperatureUnit = text(10)(units.temperature_2m);
  const windUnit = text(10)(units.wind_speed_10m);
  if (temperature === undefined || wind === undefined || !temperatureUnit || !windUnit || !instant(fetchedAt)) {
    throw new Error("Invalid weather data");
  }
  return {
    temperature: { value: temperature, unit: temperatureUnit },
    wind: { value: wind, unit: windUnit },
    fetchedAt,
    stale: false,
    source: {
      name: "Open-Meteo",
      url: "https://open-meteo.com/",
      license: "CC BY 4.0",
      licenseUrl: "https://open-meteo.com/en/license",
    },
  };
}

async function download(venue: Venue): Promise<unknown> {
  const fixture = process.env.WEATHER_FIXTURE;
  if (fixture) return JSON.parse(await readFile(fixture, "utf8"));
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(venue.latitude));
  url.searchParams.set("longitude", String(venue.longitude));
  url.searchParams.set("current", "temperature_2m,wind_speed_10m");
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!response.ok) throw new Error("Weather request failed");
  return response.json();
}

export function weatherService(load = download, now = Date.now) {
  const cache = new Map<string, { at: number; data: Weather }>();
  return async (venue: Venue): Promise<Weather> => {
    const key = `${venue.latitude},${venue.longitude}`;
    const saved = cache.get(key);
    if (saved && now() - saved.at < TTL) return saved.data;
    try {
      const at = now();
      const data = normalize(await load(venue), new Date(at).toISOString());
      cache.set(key, { at, data });
      return data;
    } catch {
      if (saved) return { ...saved.data, stale: true };
      throw new ApiError(503, "WEATHER_UNAVAILABLE", "Ауа райы уақытша қолжетімсіз.");
    }
  };
}
