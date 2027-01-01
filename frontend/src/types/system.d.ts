declare namespace System {
  interface Announcements {
    text: string;
    link: string;
    hash: string;
    dismissible: boolean;
    timestamp: string;
  }

  interface Task {
    interval: string;
    job_id: string;
    job_running: boolean;
    name: string;
    next_run_in: string;
    next_run_time: string;
  }

  interface Jobs {
    job_id: number;
    job_name: string;
    status: string;
    last_run_time: string;
    is_cancellable: boolean;
    is_progress: boolean;
    is_signalr: boolean;
    progress_value: number;
    progress_max: number;
    progress_message: string;
    duration: number;
    /** Queue lane of the job, null when it has none. */
    queue_lane: string | null;
    /** Subtitle flow step the job is working on, null outside the flow. */
    flow_step: string | null;
    /** What the job works on. Missing until the API is asked for the job, null when it is not about one media. */
    media?: JobMedia | null;
    /** Subtitles files the job works on. */
    paths?: string[];
  }

  interface JobMedia {
    type: "episode" | "movie";
    series_id: number | null;
    media_id: number | null;
    title: string | null;
    year: string | null;
    season: number | null;
    episode: number | null;
    episode_title: string | null;
  }

  interface Status {
    bazarr_config_directory: string;
    bazarr_directory: string;
    bazarr_version: string;
    database_engine: string;
    database_migration: string;
    operating_system: string;
    package_version: string;
    python_version: string;
    radarr_version: string;
    sonarr_version: string;
    start_time: number;
    timezone: string;
    cpu_cores: number;
  }

  interface Backups {
    type: string;
    filename: string;
    size: string;
    date: string;
    id: number;
  }

  interface Health {
    object: string;
    issue: string;
  }

  interface Provider {
    name: string;
    status: string;
    retry: string;
  }

  interface Service {
    kind: "provider" | "translator" | "audio";
    name: string;
    label: string;
    status: "ok" | "throttled" | "unavailable";
    reason: string | null;
    since: string | null;
    retry: string | null;
  }

  type LogType = "INFO" | "WARNING" | "ERROR" | "DEBUG";

  interface Log {
    type: System.LogType;
    timestamp: string;
    message: string;
    exception?: string;
  }
}
