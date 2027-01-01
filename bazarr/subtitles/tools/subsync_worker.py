# coding=utf-8

"""
Standalone ffsubsync worker. Bazarr launches it as a separate process so the CPU-heavy synchronization doesn't hold
the main process GIL and starve the web server.

Protocol:
  stdin:  one JSON object {"args": [...ffsubsync cli args...], "log_level": int}
          To only read the references of a video, it also has "reference": {"folder": where to write them,
          "stream": the track asked for or null, "stored": [tracks that are not needed again],
          "preferred_audio": "a:N"|null}. The result is then {"tracks": [{"stream": "s:0", "source": str, "file": name
          of its .npy in the folder, "complete": bool}], "chosen": the best track for the dialogue, null when some
          were not read}; an incomplete track comes from a read that failed half way and must not be kept
  stdout: JSON lines {"type": "progress", "processed": float, "total": float|None}
                     {"type": "result", "result": {...}}
                     {"type": "error", "message": str}
  stderr: JSON lines {"name": str, "levelno": int, "msg": str} for each log record

This module must not import anything from Bazarr's `app` package: those imports have side effects (config loading,
database connection...).
"""

import json
import logging
import os
import re
import subprocess
import sys
import traceback

from threading import Thread

_bazarr_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(_bazarr_dir, '..', 'custom_libs'))
sys.path.insert(0, os.path.join(_bazarr_dir, '..', 'libs'))
sys.path.insert(0, os.path.join(_bazarr_dir, '..'))

_stdout = sys.stdout


def _emit(message):
    _stdout.write(json.dumps(message) + '\n')
    _stdout.flush()


class _JsonStderrHandler(logging.Handler):
    def emit(self, record):
        try:
            msg = record.getMessage()
            if record.exc_info:
                msg = f'{msg}\n{"".join(traceback.format_exception(*record.exc_info))}'
            sys.stderr.write(json.dumps({'name': record.name, 'levelno': record.levelno, 'msg': msg}) + '\n')
            sys.stderr.flush()
        except Exception:
            pass


def _on_progress(info):
    _emit({'type': 'progress', 'processed': info.processed_seconds, 'total': info.total_seconds})


def _collect_rejections(engine):
    """Keep the measures of the alignments ffsubsync does not trust: its result only says it was not successful."""
    assess = engine.assess_alignment_quality
    rejections = []

    def measured(best_score, offset_seconds, scale_factor, *, min_score, max_offset_seconds, max_framerate_deviation):
        reasons = assess(best_score, offset_seconds, scale_factor, min_score=min_score,
                         max_offset_seconds=max_offset_seconds, max_framerate_deviation=max_framerate_deviation)
        if reasons:
            deviation = abs(scale_factor - 1.0)
            rejections.extend(
                {'code': code, 'value': round(float(value), 3), 'limit': float(limit)}
                for code, value, limit, rejected in (
                    ('score', best_score, min_score, best_score < min_score),
                    ('offset', offset_seconds, max_offset_seconds, abs(offset_seconds) > max_offset_seconds),
                    ('framerate', deviation, max_framerate_deviation, deviation > max_framerate_deviation),
                ) if rejected)
        return reasons

    engine.assess_alignment_quality = measured
    return rejections


# Tracks that do not follow the dialogue: a few translated signs, songs, somebody talking over the film
_PARTIAL_SUBTITLES = re.compile(r'forced|forzad|signs|songs|comment|comentari', re.IGNORECASE)
_COMMENTARY = re.compile(r'comment|comentari', re.IGNORECASE)
# Subtitles that say less than this part of the video are not its dialogue
_MIN_DIALOGUE = 0.05
# Audio that ends before this part of the video was not read to the end
_MIN_AUDIO = 0.9
# What ffmpeg says when it could not read the file to the end; its exit code is often 0 then
_READ_ERROR = re.compile(rb'read error|error reading|input/output error|error during demuxing|ended prematurely',
                         re.IGNORECASE)


def _describe(stream):
    kind = 'audio' if stream['codec_type'] == 'audio' else 'subtitles'
    return f"{kind} {stream['position']}, {stream.get('tags', {}).get('language') or 'unknown language'}"


def _probe(video, ffmpeg_path):
    from ffsubsync.ffmpeg_utils import ffmpeg_bin_path, subprocess_args

    output = subprocess.run([ffmpeg_bin_path('ffprobe', False, ffmpeg_resources_path=ffmpeg_path), '-loglevel', 'fatal',
                             '-show_streams', '-show_format', '-of', 'json', video],
                            **{**subprocess_args(include_stdout=True), 'stderr': subprocess.DEVNULL}).stdout
    data = json.loads(output or b'{}')
    positions = {}
    for stream in data.get('streams', []):
        kind = stream.get('codec_type')
        stream['position'] = positions.get(kind, 0)
        positions[kind] = stream['position'] + 1
    return data


def _title(stream):
    return stream.get('tags', {}).get('title') or ''


def _name(stream):
    return f"{stream['codec_type'][0]}:{stream['position']}"


def _make_detector(args):
    from ffsubsync import speech_transformers
    from ffsubsync.constants import SAMPLE_RATE

    make = (speech_transformers._make_auditok_detector if 'auditok' in args.vad
            else speech_transformers._make_webrtcvad_detector)
    return make(SAMPLE_RATE, args.frame_rate, args.non_speech_label)


def _detect_speech(pipe, args, on_progress, speech):
    """Add to the list ``speech`` when somebody speaks in the audio that comes from the pipe."""
    import numpy as np

    bytes_per_second = 2 * args.frame_rate
    read = 0
    try:
        detect = _make_detector(args)
        while chunk := pipe.read(100 * bytes_per_second):
            speech.append(detect(np.frombuffer(chunk, np.uint8)))
            read += len(chunk)
            if on_progress:
                on_progress(read / bytes_per_second)
    except Exception:
        logging.getLogger(__name__).exception('could not detect speech in an audio track')
        speech[:] = [np.zeros(0)]  # not read to the end, so it is tried again the next time
        while pipe.read(1 << 20):  # ffmpeg would wait forever for somebody to read, and the other tracks with it
            pass
    finally:
        pipe.close()


def _run_ffmpeg(args, streams, folder, duration):
    """Read the video once, for all these tracks.

    Return ({index: path of the subtitles or speech of the audio}, exit code is right, whether the read was cut short,
    which another time may not happen).
    """
    from ffsubsync.ffmpeg_utils import ffmpeg_bin_path

    command = [ffmpeg_bin_path('ffmpeg', False, ffmpeg_resources_path=args.ffmpeg_path), '-loglevel', 'error',
               '-nostdin', '-y', '-i', args.reference]
    found, pipes, inherited = {}, {}, []
    for stream in streams:
        command += ['-map', f"0:{stream['index']}"]
        if stream['codec_type'] == 'subtitle':
            found[stream['index']] = os.path.join(folder, f"{stream['index']}.srt")
            command += ['-f', 'srt', found[stream['index']]]
            continue
        found[stream['index']] = []
        target = 1
        if pipes:
            pipes[stream['index']], target = os.pipe()
            inherited.append(target)
        else:
            pipes[stream['index']] = None  # the standard output
        # the same audio ffsubsync analyzes
        command += ['-f', 's16le', '-ac', '1', '-acodec', 'pcm_s16le', '-af', 'aresample=async=1',
                    '-ar', str(args.frame_rate), f'pipe:{target}']

    def on_progress(seconds):
        _emit({'type': 'progress', 'processed': min(seconds, duration), 'total': duration})

    with open(os.path.join(folder, 'ffmpeg.log'), 'w+b') as log:  # nobody reads a pipe, it would fill up
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=log,
                                   **({'pass_fds': inherited} if inherited else {}))
        for target in inherited:
            os.close(target)
        threads = [Thread(target=_detect_speech, args=(
            process.stdout if source is None else os.fdopen(source, 'rb'), args,
            on_progress if source is None and duration else None, found[index])) for index, source in pipes.items()]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        process.wait()
        log.seek(0)
        unread = bool(_READ_ERROR.search(log.read()))
    return found, process.returncode == 0, unread or process.returncode < 0


def _can_be_read(args, stream):
    """Whether ffmpeg can start with this track alone; it takes a moment, whatever the size of the video."""
    from ffsubsync.ffmpeg_utils import ffmpeg_bin_path

    output = 'srt' if stream['codec_type'] == 'subtitle' else 's16le'
    return subprocess.run([ffmpeg_bin_path('ffmpeg', False, ffmpeg_resources_path=args.ffmpeg_path), '-loglevel',
                           'fatal', '-nostdin', '-t', '1', '-i', args.reference, '-map', f"0:{stream['index']}", '-f',
                           output, '-'], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode == 0


def _subtitles_speech(path):
    from ffsubsync.speech_transformers import make_subtitle_speech_pipeline

    if not os.path.isfile(path) or not os.path.getsize(path):
        return None
    try:
        return make_subtitle_speech_pipeline().fit(path).transform(path)
    except Exception as e:
        logging.getLogger(__name__).info('embedded subtitles %s not usable: %s', os.path.basename(path), e)
        return None


def _length(stream, duration):
    """Seconds this track lasts: a single track, often subtitles, can make the video look longer than the others."""
    length = stream.get('duration') or stream.get('tags', {}).get('DURATION') or ''
    try:
        seconds = 0
        for part in length.split(':'):
            seconds = seconds * 60 + float(part)
    except ValueError:
        return duration
    return min(seconds, duration) if seconds and duration else seconds or duration


def _read_tracks(args, streams, folder, duration):
    """Return ({index: (speech, complete)}, whether one of the tracks spoiled the others).

    The tracks that say nothing usable are left out.
    """
    import numpy as np

    found, succeeded, cut = _run_ffmpeg(args, streams, folder, duration)
    if not succeeded and not cut and len(streams) > 1:
        # one bad track makes the others fail too
        good = [stream for stream in streams if _can_be_read(args, stream)]
        if good and len(good) < len(streams):
            streams = good
            found, succeeded, cut = _run_ffmpeg(args, streams, folder, duration)
    speeches, whole = {}, []
    for stream in (s for s in streams if s['codec_type'] == 'audio' and found[s['index']]):
        speech = np.concatenate(found[stream['index']])
        whole.append(len(speech) / 100 >= _length(stream, duration) * _MIN_AUDIO)
        speeches[stream['index']] = speech, succeeded and not cut and whole[-1]
    for stream in (s for s in streams if s['codec_type'] == 'subtitle'):
        speech = _subtitles_speech(found[stream['index']])
        if speech is not None:
            # nothing in subtitles says where they should end, but all the audio ending early does
            speeches[stream['index']] = speech, succeeded and not cut and (any(whole) or not whole)
    return speeches, not succeeded and not cut and len(streams) > 1


def _is_commentary(stream):
    return bool(stream.get('disposition', {}).get('comment') or _COMMENTARY.search(_title(stream)))


def _choose_audio(streams, preferred_audio=None):
    """Return the audio track in the original language, else the default one, else the first; never a commentary."""
    audio = [s for s in streams if s.get('codec_type') == 'audio' and not _is_commentary(s)]
    return next((s for s in audio if f"a:{s['position']}" == preferred_audio), None) \
        or next((s for s in audio if s.get('disposition', {}).get('default')), audio[0] if audio else None)


def _is_text(stream):
    from ffsubsync.speech_transformers import _BITMAP_SUBTITLE_CODECS

    return stream.get('codec_type') == 'subtitle' and stream.get('codec_name') not in _BITMAP_SUBTITLE_CODECS


def _is_dialogue(stream):
    """Whether these are subtitles of everything that is said, as far as the video tells."""
    disposition = stream.get('disposition', {})
    return _is_text(stream) and not disposition.get('forced') and not disposition.get('comment') \
        and not _PARTIAL_SUBTITLES.search(_title(stream))


def choose_reference(data, read_subtitles, read_audio, preferred_audio=None):
    """Return (speech, stream) of the track that follows the dialogue best.

    The complete embedded subtitles with the most dialogue. Without any, or when they say too little for the length of
    the video, the audio.
    """
    streams = data.get('streams', [])
    subtitles = [s for s in streams if _is_dialogue(s)]
    audio = _choose_audio(streams, preferred_audio)

    spoken = read_subtitles(subtitles) if subtitles else []
    best = max(spoken, key=lambda found: found[0].sum(), default=None)
    duration = float(data.get('format', {}).get('duration') or 0)
    if best is not None and best[0].sum() > 0 and (
            audio is None or best[0].sum() / 100 >= duration * _MIN_DIALOGUE):
        return best
    if audio is None:
        raise ValueError('the video has no audio or text subtitles to use as reference')
    return read_audio(audio), audio


def _read_references(args, options):
    """Write to the folder when somebody speaks in the video args.reference, according to each of its tracks."""
    import numpy as np

    data = _probe(args.reference, args.ffmpeg_path)
    folder, wanted = options['folder'], options['stream']  # Bazarr removes it, also when this process is killed
    duration = float(data.get('format', {}).get('duration') or 0)
    streams = data.get('streams', [])
    usable = [s for s in streams if s.get('codec_type') == 'audio' or _is_text(s)]
    asked = next((s for s in usable if _name(s) == wanted), None)
    # like ffsubsync: without the track asked for, the audio
    instead = _choose_audio(streams) if wanted and (asked is None or asked['codec_type'] == 'subtitle') else None
    if wanted and not asked and not instead:
        raise ValueError(f'the video has no usable track {wanted} and no audio to use instead')

    needed = [s for s in (asked, instead) if s]
    best_audio = _choose_audio(streams, options.get('preferred_audio'))
    first_audio = next((s for s in needed if s['codec_type'] == 'audio'), best_audio)
    tracks = [s for s in usable if s in needed or (
        _name(s) not in options['stored'] and not (s['codec_type'] == 'audio' and _is_commentary(s))
        # only the standard output can be given to a process there, so a single audio per read
        and (os.name != 'nt' or s['codec_type'] == 'subtitle' or s is first_audio))]
    speeches, spoiled = _read_tracks(args, tracks, folder, duration) if tracks else ({}, False)

    if spoiled:
        # what may be needed gets a read of its own, and what fails alone too is not an option
        candidates = [s for s in tracks if s in needed or (
            not options['stored'] and (s is best_audio or _is_dialogue(s)))]
        for stream in candidates:
            speeches.update(_read_tracks(args, [stream], folder, duration)[0])
        if any(speeches[s['index']][1] for s in candidates if s['index'] in speeches):
            for stream in tracks:
                if stream['index'] in speeches and not speeches[stream['index']][1]:
                    del speeches[stream['index']]

    chosen = None
    if not options['stored']:
        read = [s for s in streams if s.get('index') in speeches]
        try:
            _, chosen = choose_reference(
                {**data, 'streams': read},
                lambda subtitles: [(speeches[s['index']][0], s) for s in subtitles],
                lambda audio: speeches[audio['index']][0], options.get('preferred_audio'))
        except ValueError:
            if not wanted:
                raise
    used = chosen if not wanted else asked if asked and asked['index'] in speeches else instead
    if used is None or used['index'] not in speeches or not len(speeches[used['index']][0]):
        raise ValueError(f'nothing could be read from the track {wanted} of the video')

    result = []
    for stream in tracks:
        if stream['index'] in speeches:
            speech, complete = speeches[stream['index']]
            file = f"{stream['index']}.npy"
            np.save(os.path.join(folder, file), speech)
            result.append({'stream': _name(stream), 'source': _describe(stream), 'file': file, 'complete': complete})
    if wanted and used is not asked:
        # the next time this track is asked for, its replacement is stored under its name
        found = next(track for track in result if track['stream'] == _name(used))
        result = [track for track in result if track['stream'] != wanted] + [{**found, 'stream': wanted}]
    if chosen and chosen['codec_type'] == 'audio' and best_audio not in tracks:
        chosen = None  # a better one is still to be read
    return {'tracks': result, 'chosen': _name(chosen) if chosen else None}


def main():
    if hasattr(os, 'nice'):
        try:
            os.nice(10)
        except OSError:
            pass

    # ffsubsync or its dependencies may print to stdout; keep stdout reserved for the protocol
    sys.stdout = sys.stderr

    payload = json.loads(sys.stdin.read())
    log_level = int(payload.get('log_level', logging.INFO))

    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)
    root.addHandler(_JsonStderrHandler())
    root.setLevel(log_level)

    try:
        from ffsubsync import ffsubsync as engine
        from ffsubsync.ffsubsync import run, make_parser

        # ffsubsync calls logging.basicConfig() at import time; make sure we're the only handler
        for handler in list(root.handlers):
            if not isinstance(handler, _JsonStderrHandler):
                root.removeHandler(handler)
        for name in ('ffsubsync.subtitle_parser', 'ffsubsync.speech_transformers', 'ffsubsync.ffsubsync',
                     'ffsubsync.aligners'):
            logging.getLogger(name).setLevel(log_level)

        args = make_parser().parse_args(args=payload['args'])
        if payload.get('reference'):
            _emit({'type': 'result', 'result': _read_references(args, payload['reference'])})
            return 0
        rejections = _collect_rejections(engine)
        result = run(args, progress_handler=_on_progress)
        if rejections and not result.get('sync_was_successful'):
            result['rejections'] = rejections
    except SystemExit as e:
        _emit({'type': 'error', 'message': f'ffsubsync arguments parsing failed (exit code {e.code})'})
        return 1
    except BaseException:
        _emit({'type': 'error', 'message': traceback.format_exc()})
        return 1

    _emit({'type': 'result', 'result': result})
    return 0


if __name__ == '__main__':
    sys.exit(main())
