import { camelCaseKeys, snakeCaseKeys } from "@/utilities/case";
import BaseApi from "./base";

const rejectedTarget = (target: RejectedSync.Target) =>
  "ids" in target
    ? { "id[]": target.ids }
    : {
        up_to: target.upTo,
        // an empty list would be sent as an empty text, which is not an id
        ...(target.except.length > 0 && { "except[]": target.except }),
      };

class SubtitlesApi extends BaseApi {
  constructor() {
    super("/subtitles");
  }

  async getRefTracksByEpisodeId(
    subtitlesPath: string,
    sonarrEpisodeId: number,
  ) {
    const response = await this.get<DataWrapper<Item.RawRefTracks>>("", {
      subtitlesPath,
      sonarrEpisodeId,
    });
    return camelCaseKeys(response.data);
  }

  async getRefTracksByMovieId(
    subtitlesPath: string,
    radarrMovieId?: number | undefined,
  ) {
    const response = await this.get<DataWrapper<Item.RawRefTracks>>("", {
      subtitlesPath,
      radarrMovieId,
    });
    return camelCaseKeys(response.data);
  }

  async info(names: string[]) {
    const response = await this.get<DataWrapper<SubtitleInfo[]>>(`/info`, {
      filenames: names,
    });
    return response.data;
  }

  async modify(action: string, form: FormType.ModifySubtitle) {
    const payload = snakeCaseKeys(form);
    const cleaned = Object.fromEntries(
      Object.entries(payload)
        .filter(([, value]) => value != null)
        .filter(([key]) => key !== "media_title"),
    );
    await this.patch("", cleaned, { action });
  }

  async autoTranslate(form: FormType.AutoTranslateSubtitle) {
    const payload = snakeCaseKeys(form);
    const cleaned = Object.fromEntries(
      Object.entries(payload).filter(([, value]) => value != null),
    );
    await this.post("/auto-translate", cleaned);
  }

  async flowStatus(type: "episode" | "movie", ids: number[]) {
    const response = await this.get<DataWrapper<FlowStatus.RawItem[]>>(
      "/flow-status",
      { type, id: ids },
    );
    return response.data.map(
      ({ next_attempt_at: nextAttemptAt, ...rest }): FlowStatus.Item => ({
        ...rest,
        nextAttemptAt,
      }),
    );
  }

  async seriesFlowStatus(seriesid: number[]) {
    const response = await this.get<DataWrapper<FlowStatus.RawSeries[]>>(
      "/flow-status/series",
      { seriesid },
    );
    return response.data.map((item) => camelCaseKeys(item));
  }

  async rejected(range: Parameter.Range) {
    return this.get<RejectedSync.Page>("/rejected", range);
  }

  async actOnRejected(
    action: RejectedSync.Action,
    target: RejectedSync.Target,
    blacklist = false,
  ) {
    await this.patch("/rejected", {
      action,
      ...rejectedTarget(target),
      blacklist,
    });
  }

  async countRejected(target: RejectedSync.Target) {
    return this.get<RejectedSync.Count>(
      "/rejected/count",
      rejectedTarget(target),
    );
  }

  async contents(subtitlePath: string) {
    const response = await this.get<DataWrapper<SubtitleContents.RawLine[]>>(
      "/contents",
      {
        subtitlePath,
      },
    );
    return response.data.map((line) => camelCaseKeys(line));
  }
}

const subtitlesApi = new SubtitlesApi();
export default subtitlesApi;
