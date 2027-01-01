interface Badge {
  episodes: number;
  movies: number;
  providers: number;
  status: number;
  sonarr_signalr: string;
  radarr_signalr: string;
  announcements: number;
}

declare namespace Language {
  type CodeType = string;
  interface Server {
    code2: CodeType;
    code3: CodeType;
    name: string;
    enabled: boolean;
  }

  interface Info {
    code2: CodeType;
    name: string;
    hi?: boolean;
    forced?: boolean;
  }

  interface RawProfileItem {
    id: number;
    audio_exclude: PythonBoolean;
    audio_only_include: PythonBoolean;
    forced: PythonBoolean;
    hi: HiPreference;
    language: CodeType;
  }

  type ProfileItem = CamelCaseKeys<RawProfileItem>;

  type ProfileType = "basic" | "enhanced";

  // Enhanced profiles: groups in priority order. The cutoff is a group id, 65535 (any group) or null.
  interface RawEnhancedGroup {
    id: number;
    operator: "AND" | "OR";
    items: RawProfileItem[];
  }

  interface RawProfile {
    name: string;
    profileId: number;
    cutoff: number | null;
    items: RawProfileItem[];
    mustContain: string[];
    mustNotContain: string[];
    originalFormat: boolean | null;
    tag: string | undefined;
    // Absent on profiles saved before profile types existed, which are basic.
    profileType?: ProfileType;
    // Only on enhanced profiles. For those, items is the flat list of every group's items.
    groups?: RawEnhancedGroup[];
  }

  // What the settings endpoint receives. Enhanced profiles send their groups instead of a flat item list.
  interface RawProfileSubmission extends Omit<RawProfile, "items"> {
    items: RawProfileItem[] | { groups: RawEnhancedGroup[] };
  }

  type Profile = CamelCaseKeys<RawProfile>;
  type EnhancedGroup = CamelCaseKeys<RawEnhancedGroup>;
}

interface RawSubtitle {
  code2: Language.CodeType;
  name: string;
  forced: boolean;
  hi: boolean;
  path: string | null | undefined; // TODO: FIX ME!!!!!!
  embedded_track_id: number | null | undefined; // TODO: FIX ME!!!!!!
  id: number;
  // Only on the subtitles of the episode and movie lists.
  origin?: Subtitle.RawOrigin | null;
}

type Subtitle = CamelCaseKeys<RawSubtitle>;

declare namespace Subtitle {
  type OriginKind =
    | "downloaded"
    | "translated"
    | "generated"
    | "extracted"
    | "uploaded"
    | "embedded"
    | "unknown";

  interface RawOrigin {
    kind: OriginKind;
    provider: string | null;
    score: number | null;
    translator: string | null;
    source_language: string | null;
    engine: string | null;
  }

  type Origin = CamelCaseKeys<RawOrigin>;
}

interface AudioTrack {
  stream: string;
  name: string;
  language: string;
}

interface RawSubtitleTrack {
  stream: string;
  name: string;
  language: string;
  forced: boolean;
  hearing_impaired: boolean;
}

type SubtitleTrack = CamelCaseKeys<RawSubtitleTrack>;

interface RawExternalSubtitle {
  name: string;
  path: string;
  language: string;
  forced: boolean;
  hearing_impaired: boolean;
}

type ExternalSubtitle = CamelCaseKeys<RawExternalSubtitle>;

interface PathType {
  path: string;
}

interface SubtitlePathType {
  subtitles_path: string;
}

interface MonitoredType {
  monitored: boolean;
}

interface RawSubtitleType {
  subtitles: RawSubtitle[];
}

type SubtitleType = CamelCaseKeys<RawSubtitleType>;

interface RawMissingSubtitleType {
  missing_subtitles: RawSubtitle[];
}

type MissingSubtitleType = CamelCaseKeys<RawMissingSubtitleType>;

interface SceneNameType {
  sceneName?: string;
}

interface TagType {
  tags: string[];
}

interface SeriesIdType {
  sonarrSeriesId: number;
}

type EpisodeIdType = SeriesIdType & {
  sonarrEpisodeId: number;
};

interface EpisodeTitleType {
  seriesTitle: string;
  episodeTitle: string;
}

interface MovieIdType {
  radarrId: number;
}

interface TitleType {
  title: string;
}

interface RawAudioLanguageType {
  audio_language: Language.Info[];
}

type AudioLanguageType = CamelCaseKeys<RawAudioLanguageType>;

interface ItemHistoryType {
  language: Language.Info;
  provider: string;
}

declare namespace Item {
  type RawBase = PathType &
    TitleType &
    TagType &
    MonitoredType &
    RawAudioLanguageType & {
      created_at_timestamp?: string | null;
      profileId: number | null;
      fanart: string;
      overview: string;
      imdbId: string;
      alternativeTitles: string[];
      poster: string;
      year: string;
    };

  type Base = CamelCaseKeys<RawBase>;

  type RawSeries = RawBase &
    SeriesIdType & {
      episodeFileCount: number;
      episodeMissingCount: number;
      ended: boolean;
      lastAired: string;
      seriesType: SonarrSeriesType;
      tvdbId: number;
      audio_language_override: string | null;
    };

  type Series = CamelCaseKeys<RawSeries>;

  type RawMovie = RawBase &
    MovieIdType &
    RawSubtitleType &
    RawMissingSubtitleType &
    SceneNameType;

  type Movie = CamelCaseKeys<RawMovie>;

  type RawEpisode = PathType &
    TitleType &
    MonitoredType &
    EpisodeIdType &
    RawSubtitleType &
    RawMissingSubtitleType &
    SceneNameType &
    RawAudioLanguageType & {
      season: number;
      episode: number;
      audio_language_override: string | null;
    };

  type Episode = CamelCaseKeys<RawEpisode>;

  interface RawRefTracks {
    audio_tracks: AudioTrack[];
    embedded_subtitles_tracks: RawSubtitleTrack[];
    external_subtitles_tracks: RawExternalSubtitle[];
  }

  type RefTracks = CamelCaseKeys<RawRefTracks>;
}

declare namespace Wanted {
  type RawBase = MonitoredType &
    TagType &
    SceneNameType & {
      hearing_impaired: boolean;
      missing_subtitles: RawSubtitle[];
    };

  type Base = CamelCaseKeys<RawBase>;

  type RawEpisode = RawBase &
    EpisodeIdType &
    EpisodeTitleType & {
      episode_number: string;
      seriesType: SonarrSeriesType;
    };

  type Episode = CamelCaseKeys<RawEpisode>;

  type RawMovie = RawBase & MovieIdType & TitleType;

  type Movie = CamelCaseKeys<RawMovie>;
}

declare namespace Blacklist {
  type RawBase = ItemHistoryType & {
    parsed_timestamp: string;
    timestamp: string;
    subs_id: string;
  };

  type RawMovie = RawBase & MovieIdType & TitleType;

  type RawEpisode = RawBase &
    EpisodeTitleType &
    SeriesIdType & {
      episode_number: string;
    };

  type Base = CamelCaseKeys<RawBase>;
  type Movie = CamelCaseKeys<RawMovie>;
  type Episode = CamelCaseKeys<RawEpisode>;
}

declare namespace History {
  type RawBase = SubtitlePathType &
    TagType &
    MonitoredType &
    Partial<ItemHistoryType> & {
      action: number;
      blacklisted: boolean;
      score?: string;
      subs_id?: string;
      parsed_timestamp: string;
      timestamp: string;
      description: string;
      upgradable: boolean;
      matches: string[];
      dont_matches: string[];
    };

  type RawMovie = RawBase & MovieIdType & TitleType;

  type RawEpisode = RawBase &
    EpisodeIdType &
    EpisodeTitleType & {
      episode_number: string;
    };

  type Base = CamelCaseKeys<RawBase>;
  type Movie = CamelCaseKeys<RawMovie>;
  type Episode = CamelCaseKeys<RawEpisode>;

  type StatItem = {
    count: number;
    date: string;
  };

  type Stat = {
    movies: StatItem[];
    series: StatItem[];
  };

  type TimeFrameOptions = "week" | "month" | "trimester" | "year";
  type ActionOptions = 1 | 2 | 3;
}

declare namespace Parameter {
  interface Range {
    start: number;
    length: number;
  }

  interface ListFilters {
    monitored?: boolean;
    missing?: boolean;
    profileId?: number;
    audioLanguage?: string;
    tags?: string[];
    ended?: boolean;
  }

  interface ListQuery extends Range {
    sortBy?: string;
    sortOrder?: "asc" | "desc";
    filters?: ListFilters;
  }

  // ListQuery without the paging fields, as managed by the filter/sort UI
  // state (URL params) and passed to the pagination hooks.
  type ListState = Omit<ListQuery, "start" | "length">;
}

declare namespace Plex {
  interface Pin {
    pinId: string;
    code: string;
    clientId: string;
    authUrl: string;
  }

  interface RawValidationResult {
    valid: boolean;
    auth_method?: string;
    username?: string;
    email?: string;
    error?: string;
    code?: string;
  }

  type ValidationResult = CamelCaseKeys<RawValidationResult>;

  interface PinCheckResult {
    authenticated: boolean;
    username?: string;
    email?: string;
    error?: string;
  }

  interface ServerConnection {
    uri: string;
    protocol: string;
    address: string;
    port: number;
    local: boolean;
    available?: boolean;
    latency?: number;
  }

  interface Server {
    name: string;
    machineIdentifier: string;
    connections: ServerConnection[];
    version: string;
    platform: string;
    device: string;
    bestConnection?: ServerConnection | null;
  }

  interface Library {
    key: string;
    title: string;
    type: string;
    count: number;
    agent: string;
    scanner: string;
    language: string;
    uuid: string;
    updatedAt: number;
    createdAt: number;
    locations: string[];
  }

  interface RawWebhookResult {
    success: boolean;
    message: string;
    webhook_url?: string;
    total_webhooks?: number;
  }

  type WebhookResult = CamelCaseKeys<RawWebhookResult>;

  interface WebhookInfo {
    url: string;
  }

  interface RawPlexPassSubscription {
    active: boolean;
    has_webhooks_feature: boolean;
    plan: string | null;
  }

  type PlexPassSubscription = CamelCaseKeys<RawPlexPassSubscription>;

  interface RawWebhookList {
    webhooks: WebhookInfo[];
    count: number;
    plexPassSubscription?: RawPlexPassSubscription;
  }

  type WebhookList = CamelCaseKeys<RawWebhookList>;

  interface AutopulseResult {
    success: boolean;
    message: string;
  }

  interface RawAutopulseConfig {
    config_yaml: string;
    server_name: string;
    rewrite_detected?: boolean;
    rewrite_suggestion?: string;
    template_info?: string;
  }

  type AutopulseConfig = CamelCaseKeys<RawAutopulseConfig>;

  interface AutopulseLibrary {
    key: string;
    title: string;
    type: string;
    locations: string[];
  }
}

interface RawSearchResultType {
  matches: string[];
  dont_matches: string[];
  language: string;
  forced: PythonBoolean;
  hearing_impaired: PythonBoolean;
  orig_score: number;
  provider: string;
  release_info: string[];
  score: number;
  score_without_hash: number;
  subtitle: unknown;
  uploader?: string;
  url?: string;
  original_format: PythonBoolean;
}

type SearchResultType = CamelCaseKeys<RawSearchResultType>;

interface ReleaseInfo {
  current: boolean;
  date: string;
  name: string;
  prerelease: boolean;
  body: string[];
}

interface SubtitleInfo {
  filename: string;
  episode: number;
  season: number;
}

declare namespace SubtitleContents {
  interface RawLineTime {
    hours: number;
    minutes: number;
    seconds: number;
    total_seconds: number;
    microseconds: number;
  }

  type LineTime = CamelCaseKeys<RawLineTime>;

  interface RawLine {
    index: number;
    content: string;
    proprietary: string;
    start: RawLineTime;
    end: RawLineTime;
    // duration: LineTime;
  }

  type Line = CamelCaseKeys<RawLine>;

  // interface Contents extends Array<Line> {}
}

type ItemSearchResult = Partial<SeriesIdType> &
  Partial<MovieIdType> & {
    title: string;
    year: string;
    poster: string;
  };

type BackendError = {
  code: number;
  message: string;
};

declare namespace RejectedSync {
  type Action = "retry" | "dismiss" | "delete";

  interface Reason {
    /** score, offset, framerate, unsure, error, job or unknown. */
    code: string;
    value?: number;
    limit?: number;
    detail?: string;
  }

  /** What to act on: some items, or everything listed when last_id was upTo. */
  type Target = { ids: number[] } | { upTo: number; except: number[] };

  interface Count {
    total: number;
    /** How many of the total are subtitle files, and not jobs. */
    files: number;
  }

  interface Page extends DataWrapperWithTotal<Item> {
    /** How many of the total are subtitle files, and not jobs. */
    files: number;
    last_id: number;
  }

  interface Item {
    id: number;
    /** A job has no media, file nor language, and its name is the title. */
    type: "episode" | "movie" | "job";
    series_id: number | null;
    media_id: number | null;
    title: string;
    season: number | null;
    episode: number | null;
    episode_title: string | null;
    path: string | null;
    language: string | null;
    hi: boolean;
    reasons: Reason[];
    /** Who delivered the file, null when there is nothing to blacklist. */
    provider: string | null;
    timestamp: string;
  }
}

declare namespace FlowStatus {
  type State = "resolved" | "running" | "queued" | "backoff" | "idle";
  type Lane = "search" | "translate" | "whisper";
  type Step = "existing" | "search" | "audio" | "sync" | "translate" | "fixes";

  interface Outcome {
    stage: Step;
    // Open ended: the backend may report statuses this screen does not know.
    status: string;
    at: string;
  }

  interface RawItem {
    id: number;
    state: State;
    lane: Lane | null;
    step: Step | null;
    position: number | null;
    next_attempt_at: string | null;
    missing: string[];
    last: Outcome | null;
    reasons: string[];
  }

  type Item = Omit<RawItem, "next_attempt_at"> & {
    nextAttemptAt: string | null;
  };

  // Missing subtitles of one series counted by state.
  interface RawSeries {
    series_id: number;
    missing: number;
    running: { step: Step | null; count: number }[];
    queued: number;
    backoff: number;
    no_result: number;
    idle: number;
  }

  type Series = CamelCaseKeys<RawSeries>;
}

declare namespace Destination {
  type Kind = "apprise" | "webhook" | "autoscan" | "plex" | "jellyfin";

  /** Media servers have an empty one: their connection lives in the settings. */
  interface Config {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    username?: string;
    password?: string;
    skip_manual?: boolean;
  }

  interface Item {
    id: number;
    kind: Kind;
    name: string;
    enabled: boolean;
    config: Config;
    events: string[];
  }

  interface Input {
    kind: Kind;
    name: string;
    enabled?: boolean;
    config: Config;
    events: string[];
  }

  type Changes = Partial<Omit<Item, "id" | "kind">>;

  interface EventDefinition {
    id: string;
    label: string;
    description: string;
  }

  interface Catalog {
    data: EventDefinition[];
    kinds: { kind: Kind; events: string[] }[];
  }
}
