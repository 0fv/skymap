export type MagiVote = "APPROVED" | "CAUTION" | "ABORT";
export type TargetMode = "deepsky" | "milkyway" | "planetary" | "meteor";

export interface SavedSpot {
  sqm?: number;
  id: string;
  name: string;
  lat: number;
  lon: number;
  category: string;
  accessNote: string;
}

export interface SpaceWeatherInfo {
  kp: number;
  stormScale: string;
  auroraAlert: string;
  observedAt: string;
  available: boolean;
}

export interface MeteorEvent {
  name: string;
  en: string;
  peakDate: string;
  daysUntil: number;
  zhr: number;
  status: string;
  note: string;
}

export interface NightForecastSummary {
  dayOffset: number;
  dateLabel: string;
  weekdayCn: string;
  isWeekend: boolean;
  moonIllumPct: number;
  avgCloudPct: number | null;
  bestScore: number | null;
  bestName: string | null;
  grade: "S" | "A" | "B" | "C" | "D";
}

export interface CloudLayers {
  total: number;
  low: number;
  mid: number;
  high: number;
}

export interface HourlyPoint {
  time: string;
  aod: number | null;
  pm25: number | null;
  cloudTotal: number;
  cloudLow: number | null;
  cloudMid: number | null;
  cloudHigh: number | null;
  temp: number | null;
  humidity: number | null;
  dewPoint: number | null;
  windSpeed10m: number | null;
  windSpeed80m: number | null;
  jetStreamKmh: number | null;
  visibilityKm: number | null;
  precipProb: number | null;
}

export interface ModelForecast {
  model: "ecmwf" | "icon" | "gfs";
  magiNode: "MELCHIOR-1" | "BALTHASAR-2" | "CASPER-3";
  label: string;
  available: boolean;
  nightAvgCloud: CloudLayers | null;
  hourly: HourlyPoint[];
  magiVote: MagiVote;
  voteReason: string;
}

export interface LightPollutionInfo {
  bortle: number;
  sqm: number;
  radiance: number;
  label: string;
  source: "NASA_VIIRS_TILE" | "ESTIMATED" | "CALIBRATED";
  directionGlow?: (number | null)[];
}

export interface MoonInfo {
  fraction: number;
  illuminationPct: number;
  phase: number;
  phaseNameCn: string;
  phaseNameEn: string;
  ageDays: number;
  altitudeDeg: number;
  azimuthDeg: number;
  nightMaxAltitudeDeg: number;
  nightAvgAltitudeDeg: number;
  moonrise: string | null;
  moonset: string | null;
  moonlessStart: string | null;
  moonlessEnd: string | null;
  moonlessWindow: string;
  moonlessFraction: number;
  interferenceScore: number;
}

export interface TwilightWindow {
  sunset: string | null;
  dusk: string | null;
  nauticalDusk: string | null;
  astronomicalDusk: string | null;
  astronomicalDawn: string | null;
  sunrise: string | null;
  darkHours: number;
  milkyWayStatus: string;
  milkyWayPeakAlt: number;
}

export interface AtmosphericInfo {
  aod: number | null;
  pm25: number | null;
  visibilityKm: number | null;
  humidityPct: number | null;
  dewSpreadC: number | null;
  windSpeed10m: number | null;
  windShear: number | null;
  jetStreamKmh: number | null;
  seeingIndex: number;
  transparencyIndex: number;
  tempC: number | null;
  precipProbPct: number | null;
}

export interface SpotScores {
  total: number;
  weatherGate: number;
  effectiveSqm: number;
  cloud: number;
  lightPollution: number;
  atmosphere: number;
  moon: number;
  elevation: number;
  proximity: number;
}

export interface CandidateSpot {
  id: string;
  name: string;
  category: string;
  accessNote: string;
  source: "CURATED" | "OSM_POI" | "GEO_FILL" | "SAVED";
  sector: string;
  bearing: string;
  distanceKm: number;
  estDriveMin: number;
  lat: number;
  lon: number;
  elevationM: number | null;
  lightPollution: LightPollutionInfo;
  ecmwf: ModelForecast;
  icon: ModelForecast;
  gfs: ModelForecast;
  consensusCloud: CloudLayers | null;
  modelAgreementPct: number | null;
  modelCount: number;
  status: "ready" | "limited" | "unavailable";
  reason: string;
  zone: string;
  moon: MoonInfo;
  twilight: TwilightWindow;
  timeline: Array<{
    start: string;
    end: string;
    score: number | null;
    cloud: number | null;
    moonAlt: number;
    target: string;
    altitude: number;
  }>;
  leaveAt: string | null;
  recommendedStart: string | null;
  recommendedEnd: string | null;
  darkClearStart: string | null;
  darkClearEnd: string | null;
  targets: SkyTarget[];
  atmosphere: AtmosphericInfo;
  scores: SpotScores;
  grade: "S" | "A" | "B" | "C" | "D";
  observationTag: string;
  bestClearHours: number;
  bestClearStart: string | null;
  bestClearEnd: string | null;
  magiConsensus: MagiVote;
  magiVotes: {
    melchior: MagiVote;
    balthasar: MagiVote;
    casper: MagiVote;
  };
  summary: string;
}

export interface SkyTarget {
  code: string;
  name: string;
  type: string;
  constellation: string;
  magnitude: string;
  bestWindow: string;
  note: string;
}

export interface ScanResponse {
  timestamp: string;
  origin: {
    name: string;
    lat: number;
    lon: number;
    elevationM: number | null;
  };
  radiusKm: number;
  mode: "balanced" | "darksky" | "nearby";
  targetMode: TargetMode;
  dayOffset: number;
  fiveNights: NightForecastSummary[];
  spaceWeather: SpaceWeatherInfo;
  meteorEvents: MeteorEvent[];
  moon: MoonInfo;
  twilight: TwilightWindow;
  satellite: {
    irTileUrl: string;
    irLayerId: string;
    irSourceName: string;
    irMaxNativeZoom: number;
    irFrames: Array<{ timeIso: string; label: string; tileUrl: string }>;
    viirsDate: string;
  };
  recommendedTargets: SkyTarget[];
  spots: CandidateSpot[];
  bestSpotId: string | null;
  originSpotId: string;
}
