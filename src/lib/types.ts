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
  isWater?: boolean;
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
  confidence: number | null;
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
  cloudTotal: number | null;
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

export interface ModelScoreSummary {
  stargazingIndex: number | null;
  clearHours: number;
  avgEffCloud: number | null;
  maxPrecipProb: number | null;
  transparencyIndex: number | null;
  seeingIndex: number | null;
  sharedFields: string[];
  coveragePct?: number;
  missingPrecipHours?: number;
}

export interface ModelTiming {
  runAt: string | null;
  publishedAt: string | null;
  fetchedAt: string | null;
  cacheAgeMinutes: number | null;
  freshness: "fresh" | "stale" | "unknown" | "offline";
}

export interface HourQuality {
  confidence: number | null;
  leadBand: "0–24h" | "24–48h" | "48–72h" | "72h+";
  modelCount: number;
  missing: string[];
  cloudSpread: number | null;
  rainSpread: number | null;
}

export interface ObservingWindow {
  start: string;
  end: string;
  score: number;
  confidence: number;
  modelCount: number;
  moonFree: boolean;
  rain: number;
  departureRain: number | null;
  travelRain: number | null;
}

export interface ModelForecast {
  timing: ModelTiming;
  model: "ecmwf" | "aifs" | "icon" | "gfs";
  magiNode: "MELCHIOR-1" | "AIFS-AI" | "BALTHASAR-2" | "CASPER-3";
  label: string;
  available: boolean;
  nightAvgCloud: CloudLayers | null;
  hourly: HourlyPoint[];
  magiVote: MagiVote;
  voteReason: string;
  summary?: ModelScoreSummary;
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

export interface ModelTimelineSlot {
  score: number | null;
  cloud: number | null;
  cloudLow: number | null;
  cloudMid: number | null;
  cloudHigh: number | null;
  precipProb: number | null;
  transparency: number | null;
  seeing: number | null;
  humidity: number | null;
  dewSpreadC: number | null;
  windSpeed10m: number | null;
  jetStreamKmh: number | null;
  missingPrecip?: boolean;
}

export interface TimelineSlot {
  quality: HourQuality;
  start: string;
  end: string;
  score: number | null;
  cloud: number | null;
  cloudLow: number | null;
  cloudMid: number | null;
  cloudHigh: number | null;
  transparency: number | null;
  seeing: number | null;
  humidity: number | null;
  dewSpreadC: number | null;
  windSpeed10m: number | null;
  jetStreamKmh: number | null;
  precipProb: number | null;
  moonAlt: number;
  moonSep: number | null;
  target: string;
  track: string;
  minimumAltitude: number;
  clear: boolean;
  aod: number | null;
  altitude: number;
  azimuth: number;
  modelScores?: { ecmwf: number | null; aifs: number | null; icon: number | null; gfs: number | null };
  modelClouds?: { ecmwf: number | null; aifs: number | null; icon: number | null; gfs: number | null };
  models?: {
    ecmwf: ModelTimelineSlot | null;
    aifs: ModelTimelineSlot | null;
    icon: ModelTimelineSlot | null;
    gfs: ModelTimelineSlot | null;
  };
}

export interface TargetPlanInfo {
  code: string;
  name: string;
  type: string;
  constellation: string;
  magnitude: string;
  riseTime: string | null;
  setTime: string | null;
  transitTime: string | null;
  transitAltitudeDeg: number;
  maxAltitudeDeg: number;
  nightMaxAltitudeDeg: number;
  nightPeakTime: string | null;
  minMoonSeparationDeg: number | null;
  avgAzimuthDeg: number;
  directionLabel: string;
  directionGlow: number | null;
  horizonObstructionDeg: number | null;
  observableStart: string | null;
  observableEnd: string | null;
  observableHours: number;
  clearObservableStart: string | null;
  clearObservableEnd: string | null;
  clearObservableHours: number;
}

export interface CandidateSpot {
  id: string;
  name: string;
  category: string;
  accessNote: string;
  isWater?: boolean;
  source: "CURATED" | "OSM_POI" | "GEO_FILL" | "SAVED";
  sector: string;
  bearing: string;
  distanceKm: number;
  estDriveMin: number;
  lat: number;
  lon: number;
  elevationM: number | null;
  horizonDeg?: number[] | null;
  lightPollution: LightPollutionInfo;
  ecmwf: ModelForecast;
  aifs: ModelForecast;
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
  timeline: TimelineSlot[];
  nightScore: number | null;
  forecastConfidence: number | null;
  windows: ObservingWindow[];
  worstDisagreement: string | null;
  leaveAt: string | null;
  recommendedStart: string | null;
  recommendedEnd: string | null;
  darkClearStart: string | null;
  darkClearEnd: string | null;
  targets: SkyTarget[];
  targetPlan?: TargetPlanInfo | null;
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
    aifs: MagiVote;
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
  targetCode?: string | null;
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
