const pad = (value: number | null) => String(value).padStart(2, "0");

/** How the backend writes this media in the names of the jobs, the longest first. */
const labelsOf = (media: System.JobMedia) => {
  const { title, year, season, episode, episode_title: episodeTitle } = media;
  const number = `S${pad(season)}E${pad(episode)}`;
  return media.type === "movie"
    ? [`${title} (${year})`, `${title}`]
    : [
        `${title} - ${number} - ${episodeTitle}`,
        `${title} ${number}`,
        `${title} ${season}:${episode}`,
        `${title}`,
      ];
};

/** What a job does, without the media and the files its name repeats: they are shown apart. */
export const jobAction = ({ job_name: name, media, paths }: System.Jobs) => {
  const known = [...(paths ?? []), ...(media ? labelsOf(media) : [])];
  // only as whole words: a file name may start with the title
  const repeated = known.find((text) => ` ${name} `.includes(` ${text} `));
  const rest = repeated
    ? ` ${name} `
        .replace(` ${repeated} `, () => " ")
        .trim()
        .replace(/ for$/, "")
    : name;

  // "[Step] detail" in the subtitle flow, "en->es (service)" in a single translation
  const step = /^\[([^\]]+)\] ?(.*)$/.exec(rest);
  if (step) {
    return { action: step[1], detail: step[2] };
  }
  if (/^\S+->\S+ \(/.test(rest)) {
    return { action: "Translate", detail: rest };
  }
  return { action: rest || name, detail: "" };
};
