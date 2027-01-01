# Subtitle flow and event notifications

This fork replaces Bazarr's separate "classic" search, translation and Whisper options with one configurable **subtitle flow**, and replaces the per-service notification list, the Integrations menu and the external webhook with **events sent to destinations you add**. It is for someone who runs this fork and wants to know where each option lives now and what happens to a subtitle from start to finish.

## Quick path

1. Open **Settings > Subtitle flow**. Switch the steps you want on, put them in order inside each group, and save. The summary under the groups says in plain words what will happen.
2. Open **Settings > Notifications**. Add a destination, tick the events it should receive, and press **Test**.
3. Watch **Activity > Queue** while it runs, and **System > Services** when a provider, the translator or the audio engine stops answering.

## How a subtitle travels

The flow runs for every missing subtitle, whatever started it: an import, the scheduled search, a search button, the Plex playback trigger or the auto-translate API. It has two groups. A step never changes group.

| Group | Step | What it does |
|---|---|---|
| Obtain | Existing subtitles | Uses a subtitle already on disk or embedded in the video |
| Obtain | Search online | Asks the subtitle providers |
| Obtain | Generate from audio | Transcribes the audio with the first audio engine that answers |
| Process | Timing sync | Synchronizes the subtitle with the audio |
| Process | Translate | Translates into the wanted language |
| Process | Fixes | Applies the configured modifications |

### Obtain: stop at the first subtitle

- The steps other than audio run in **two rounds**: first for the wanted language, then, only when Translate is on and nothing was found, again for a language that can be translated from.
- Audio runs at its place in the order. With the default order (existing, search, audio) it is the last resort.
- A subtitle that exists in the wanted language always wins over a translation.
- With Translate off there is no second round, and audio only helps when the audio is in the wanted language.

### Process: every step that is on, in order

- **Translate** runs only when the wanted language is still missing. If the translation fails, the flow of that subtitle ends there; it is tried again on a later search.
- **The order decides the input.** Timing sync before Translate adjusts the source; after it, the translated file. The same goes for Fixes.
- **Timing sync** acts on downloads that score below the threshold of their media type (every download when the threshold option is off) and always on subtitles generated from audio. It never touches an embedded or already present subtitle.
- A file that was on disk before the run is never synchronized or modified. A file is synchronized and fixed at most once per run.

### Who translates and who transcribes

Translate and Generate from audio each have one ordered list of services. The first one does the work; when it fails, the next one starts the same file again.

| | Translate | Generate from audio |
|---|---|---|
| Services | Antigravity, Gemini, Google Translate, LibreTranslate, Lingarr, any OpenAI-compatible API | Antigravity, Groq, local Whisper |
| When all fail | The subtitle stays missing and is tried again on a later search | The flow goes on with the next Obtain step; with none left, the subtitle stays missing |

- A failure is a service that does not answer, takes too long, has no quota left or is missing a setting. Audio without speech is not a failure.
- Each service shows whether it is ready, unavailable or missing a setting. **System > Services** lists the backups too.
- **From which languages** says, for each wanted language, what it can be translated from. A named language is looked for on disk, inside the video and online. "Any other language", or an empty list, only uses what you already have.
- Audio is always written in the language that is spoken, and that subtitle is translated whatever the language list says.

### Extract on import

**Settings > Subtitle flow > When it runs > Extract on import** (off by default) saves every text subtitle embedded in a newly imported video as a file, before the flow runs, even when "Run on import" is off.

- It covers new files and replacements reported by Sonarr or Radarr. What a full sync finds later is left out, since it could be the whole library. The Sonarr and Radarr exclusion settings apply.
- The files go where the other subtitles are saved, in their original format: `Movie.Track03.en.srt`, `Movie.Track04.es.forced.ass`. The number is the track of the video, so two tracks of one language never collide and no other subtitle is overwritten. Text from MP4 files is saved as SRT.
- A commentary track is named `Movie.Track05.Commentary.en.srt`. Bazarr does not list it or translate from it.
- When the video is replaced, only its `.TrackNN` files are renewed. When it is renamed, they are renamed with it, without reading the video.
- The video is read once, whatever the number of tracks, and one video at a time. If the read is cut short nothing is saved and the job fails; the flow runs anyway.
- Image subtitles (PGS, VobSub) are left out.
- With one absolute subtitle folder for the whole library, two videos with the same file name share their extracted files, as they do with any other subtitle.
- Extracted files count as present subtitles, even if Bazarr is set to ignore embedded ones.

### What stays flexible

Every step can be switched off, moved inside its group, and told not to start until another step of the same group has finished. The first enabled step of a group has no dependency. A circular dependency is refused when you save.

## Destinations and events

Nothing is listed until you add it. Each destination receives only the events ticked for it.

| Kind | What it does | Receives |
|---|---|---|
| Apprise | Sends a message through any Apprise URL | Any event |
| Webhook | Calls a URL you choose, with your method, headers and body | Any event |
| Autoscan | Posts the video's directory to `/triggers/manual` | Subtitle file events |
| Plex | Refreshes the item (and sets the added date, if that option is on) | Subtitle file events |
| Jellyfin | Refreshes the item | Subtitle file events |

Plex and Jellyfin can be added once each. Their connection screens are reached from the destination.

| Event | When |
|---|---|
| `subtitle.downloaded`, `subtitle.upgraded` | A subtitle was downloaded, or replaced by a better one |
| `subtitle.translated`, `subtitle.generated`, `subtitle.extracted` | A subtitle was translated, generated from audio, or extracted from the video |
| `subtitle.uploaded`, `subtitle.modified`, `subtitle.deleted` | You uploaded, synchronized or modified, or deleted a subtitle |
| `flow.no_result` | The flow ended without a subtitle for something it really tried |
| `step.failed` | A step failed for a title |
| `service.unavailable` | A provider, the translator or the audio engine stopped answering (once per outage) |
| `queue.finished` | The last flow job ended |
| `import.nothing_missing` | An imported title has nothing missing |

Inside the flow each file gets **one** event, after the last step that acts on it, so a media server is refreshed once with the final content.

### Webhook variables

A webhook's URL and body accept `{{name}}` variables. They have the same names and values as the placeholders of the custom post-processing command, so a script and a webhook see the same paths.

| Variable | Value |
|---|---|
| `{{event}}`, `{{media_type}}`, `{{title}}`, `{{message}}` | What happened and to which title |
| `{{directory}}`, `{{episode}}`, `{{episode_name}}` | Full local path of the folder and of the video, and the video's name |
| `{{subtitles}}` | Full local path of the subtitle file |
| `{{subtitles_language}}`, `{{subtitles_language_code2}}`, `{{subtitles_language_code3}}` | Language name and codes (also `..._code2_dot`, `..._code3_dot`) |
| `{{provider}}`, `{{score}}`, `{{uploader}}`, `{{release_info}}`, `{{subtitle_id}}` | Where the subtitle came from |
| `{{series_id}}`, `{{episode_id}}` | Sonarr ids (the Radarr id for a movie) |
| `{{episode_language}}`, `{{episode_language_code2}}`, `{{episode_language_code3}}` | Audio language of the video |

Values are URL-encoded in the URL and JSON-escaped in a JSON body. With no body, the event is sent as JSON.

Message destinations (Apprise, webhook) have the option **Do not send events caused by a manual search pick or an upload**.

## The custom commands are untouched

The custom post-processing command and the post-translation command keep their placeholders, their `BAZARR_*` environment variables and their arguments. They now run once per file, after the last Process step that acts on it. They live in **Subtitle flow > After saving** and in the Translate step.

## Where things moved

| Before | Now |
|---|---|
| Settings > Providers | Subtitle flow > Search online |
| Settings > Subtitles (sync, modifications) | Subtitle flow > Timing sync, Fixes |
| Settings > Subtitles (file naming, custom command) | Subtitle flow > After saving |
| Translation and Whisper options | Subtitle flow > Translate, Generate from audio |
| Settings > Integrations (Plex, Jellyfin) | Notifications > add Plex or Jellyfin |
| External webhook (General) | Notifications > add a webhook |
| Plex "search when playback starts" | Subtitle flow > When it runs |
| Notification services list | Notifications > add an Apprise destination |
| History, Blacklist | Activity |
| System > Providers | System > Services |

Old addresses redirect to the new place.

## Upgrading an existing install

At the first start, once, the previous settings are carried over. Nothing is deleted from them.

- The flow's order and switches are derived from the previous options, including automatic sync and the modifications.
- Each notification service that was enabled with a URL becomes an Apprise destination that receives what it received before.
- The audio engine becomes a list (`whisperai.engines`): the engine you had, then local Whisper if it was its fallback, that is, if it has an endpoint. `whisperai.engine` is no longer read after that.
- A connected Plex or Jellyfin becomes its destination, and an enabled external webhook becomes a webhook destination that sends the same request.

- [ ] After upgrading, open Subtitle flow and read the summary: it should describe what you had.
- [ ] Open Notifications and press Test on each destination.

## Known limits

- One flow job runs per title at a time. A subtitle obtained early waits for the other languages of that title before its sync or fixes, so a long transcription delays its event.
- The status of a title shows only the last step's outcome, not the whole path.
- One destination that is slow to answer delays the others.
