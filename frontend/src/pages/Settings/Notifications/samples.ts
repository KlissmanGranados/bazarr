// Invented values that show the shape of what each event sends.
const movie = "/media/Movies/Arrival (2016)";
const video = `${movie}/Arrival (2016).mkv`;
const subtitle = `${movie}/Arrival (2016).es.srt`;

interface Sample {
  message: string;
  subtitle?: boolean;
  service?: string;
  score?: number;
  media?: boolean;
}

const samples: Record<string, Sample> = {
  "subtitle.downloaded": {
    message:
      // i18n-ignore: a sample of the English text the backend sends
      "Arrival: Spanish subtitles downloaded from opensubtitlescom with a score of 92%.",
    subtitle: true,
    service: "opensubtitlescom",
    score: 92,
  },
  "subtitle.upgraded": {
    message:
      // i18n-ignore: a sample of the English text the backend sends
      "Arrival: Spanish subtitles upgraded from podnapisi with a score of 96%.",
    subtitle: true,
    service: "podnapisi",
    score: 96,
  },
  "subtitle.translated": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: Spanish subtitles translated by Gemini.",
    subtitle: true,
    service: "Gemini",
  },
  "subtitle.generated": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: Spanish subtitles generated from audio by Whisper.",
    subtitle: true,
    service: "Whisper",
  },
  "subtitle.extracted": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: Spanish subtitles extracted.",
    subtitle: true,
  },
  "subtitle.uploaded": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: Spanish subtitles uploaded.",
    subtitle: true,
  },
  "subtitle.modified": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: Spanish subtitles modified.",
    subtitle: true,
  },
  "subtitle.deleted": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: Spanish subtitles deleted.",
    subtitle: true,
  },
  // i18n-ignore: a sample of the English text the backend sends
  "flow.no_result": { message: "Arrival: no Spanish subtitles found." },
  "step.failed": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: a subtitle flow step failed (Gemini).",
    service: "Gemini",
  },
  "service.unavailable": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Whisper is unavailable.",
    service: "Whisper",
    media: false,
  },
  // i18n-ignore: a sample of the English text the backend sends
  "queue.finished": { message: "All queued jobs have finished.", media: false },
  "import.nothing_missing": {
    // i18n-ignore: a sample of the English text the backend sends
    message: "Arrival: no missing subtitles on import.",
  },
};

export const samplePayload = (event: string) => {
  const {
    // i18n-ignore: a sample of the English text the backend sends
    message = "An event happened.",
    subtitle: hasSubtitle = false,
    service = null,
    score = null,
    media = true,
  } = samples[event] ?? {};

  return {
    event,
    time: "2026-01-15T21:04:05+00:00",
    media_type: media ? "movie" : null,
    // i18n-ignore: the title of the sample movie
    title: media ? "Arrival" : null,
    message,
    series_id: null,
    episode_id: null,
    radarr_id: media ? 42 : null,
    language: media ? "es" : null,
    hi: false,
    forced: false,
    directory: media ? movie : null,
    video_path: media ? video : null,
    subtitle_path: hasSubtitle ? subtitle : null,
    service,
    score,
    manual: false,
    extra: {},
  };
};
