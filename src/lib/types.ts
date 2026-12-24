export type MagiVote = "APPROVED" | "CAUTION" | "ABORT";
export type TargetMode = "deepsky" | "nebula" | "cluster" | "milkyway" | "planetary" | "meteor";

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
  activity: string;
  activeStart: number;
  activeEnd: number;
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
  potential: SitePotential | null;
  trip: TripAdvice;
  confidence: number | null;
  bestName: string | null;
  shortfallMinutes: number;
  target: string;
  tier: PlanTier;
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
  referenceReasons?: string[];
  equipmentWarning?: boolean;
  confidence: number | null;
  leadBand: "0–24h" | "24–48h" | "48–72h" | "72h+";
  modelCount: number;
  missing: string[];
  cloudSpread: number | null;
  rainSpread: number | null;
  notes: string[];
  advisories: string[];
}

export type DurationMode = "flexible" | "strict";
export interface PlanningOptions {
  desiredMinutes?: number;
  setupMinutes: number;
  durationMode: DurationMode;
}

export type PlanTier = "recommended" | "short" | "fair" | "reference" | "unavailable";
export interface SitePotential {
  ceiling: number;
  attainmentPct: number;
}

export interface TripAdvice {
  minimumScore: number;
  status: "onsite" | "recommended" | "belowThreshold" | "verify" | "unavailable";
}
export interface ObservingWindow {
  target: string;
  tier: PlanTier;
  minConfidence: number;
  continuousMinutes: number;
  rankingQuality: number;
  shortfallMinutes: number;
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
  referenceOnly: boolean;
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
  bortle: number | null;
  sqm: number | null;
  /** VIIRS 2025 ground radiance in nW/cm²/sr, independent of the SQM source. */
  radiance: number | null;
  label: string;
  source: "LORENZ_2025" | "ESTIMATED" | "CALIBRATED";
  /** 8 and 24 km ground radiance maxima, clockwise from north, in nW/cm²/sr. */
  directionGlow?: (number | null)[];
}

export interface MoonInfo {
  referenceTime: string;
  fraction: number;
  illuminationPct: number;
  phase: number;
  phaseNameCn: string;
  phaseNameEn: string;
  ageDays: number | null;
  altitudeDeg: number;
  azimuthDeg: number;
  nightMaxAltitudeDeg: number | null;
  nightAvgAltitudeDeg: number | null;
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
  milkyWayPeakAlt: number | null;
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
  seeingIndex: number | null;
  transparencyIndex: number | null;
  tempC: number | null;
  precipProbPct: number | null;
}

export interface ScoreDeduction {
  key: "cloud" | "light" | "moon" | "transparency" | "seeing" | "altitude" | "stability";
  label: string;
  delta: number;
  detail: string;
}

export interface SpotScores {
  total: number | null;
  rankScore: number | null;
  effectiveSqm: number | null;
  deductions: ScoreDeduction[];
  cumulative: number[];
}

export interface PhotoSample {
  start: number;
  end: number;
  score: number | null;
  state: "hidden" | "weather" | "missing" | "reference" | "eligible";
  reason: string;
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
  samples: PhotoSample[];
  effectiveCloud: number | null;
  reason: string;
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
  sizeArcmin?: [number, number] | null;
  paDeg?: number | null;
  raDeg?: number | null;
  decDeg?: number | null;
  horizonState: "crossing" | "above" | "below";
  riseTime: string | null;
  setTime: string | null;
  transitTime: string | null;
  transitAltitudeDeg: number | null;
  maxAltitudeDeg: number | null;
  nightMaxAltitudeDeg: number | null;
  nightPeakTime: string | null;
  minMoonSeparationDeg: number | null;
  avgAzimuthDeg: number | null;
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
  decisionModelCount: number;
  status: "ready" | "limited" | "unavailable";
  reason: string;
  zone: string;
  moon: MoonInfo;
  twilight: TwilightWindow;
  timeline: TimelineSlot[];
  tier: PlanTier;
  target: string;
  profile: string;
  nextVisibleStart: string | null;
  scoreStart: string | null;
  scoreEnd: string | null;
  scoreAdvisories: string[];
  durationMode: DurationMode;
  desiredMinutes: number;
  setupMinutes: number;
  coveragePct: number;
  longestMinutes: number;
  limitations: string[];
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
  potential: SitePotential | null;
  trip: TripAdvice;
  grade: "S" | "A" | "B" | "C" | "D";
  observationTag: string;
  bestClearHours: number;
  bestClearStart: string | null;
  bestClearEnd: string | null;
  magiConsensus: MagiVote;
  magiVotes: Partial<Record<"melchior" | "aifs" | "balthasar" | "casper", MagiVote>>;
  summary: string;
}

export type SkyTargetCategory =
  | "nebula"
  | "galaxy"
  | "cluster"
  | "remnant"
  | "planet"
  | "lunar"
  | "milkyway"
  | "meteor"
  | "other";

export interface SkyTarget {
  code: string;
  name: string;
  type: string;
  category?: SkyTargetCategory;
  categoryLabel?: string;
  constellation: string;
  magnitude: string;
  sizeArcmin?: [number, number] | null;
  paDeg?: number | null;
  raDeg?: number | null;
  decDeg?: number | null;
  bestWindow: string;
  note: string;
  rank?: number;
  categoryRank?: number;
  score?: number | null;
  rankingScore?: number;
  windowMinutes?: number;
  visibleMinutes?: number;
  peakAltitudeDeg?: number | null;
  tier?: PlanTier;
}

export interface SpotForecast extends CandidateSpot {
  fiveNights: NightForecastSummary[];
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
  spots: SpotForecast[];
  bestSpotId: string | null;
  originSpotId: string;
}
