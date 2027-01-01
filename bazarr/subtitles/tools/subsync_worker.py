# coding=utf-8

"""
Standalone ffsubsync worker. Bazarr launches it as a separate process so the CPU-heavy synchronization doesn't hold
the main process GIL and starve the web server.

Protocol:
  stdin:  one JSON object {"args": [...ffsubsync cli args...], "log_level": int}
          To only read the reference of a video, it also has "reference": {"output": path of the .npy to write,
          "choose": bool, "preferred_audio": "a:N"|null}. The result is then {"source": str,
          "complete": bool}; an incomplete one comes from a read that failed half way and must not be kept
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

from contextlib import contextmanager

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


def _embedded_speech(video, streams, ffmpeg_path, folder):
    """Return ([(speech, stream)], complete) of these subtitles tracks, all of them taken in a single read of the video.

    Tracks that could not be read to the end are left out.
    """
    from ffsubsync.ffmpeg_utils import ffmpeg_bin_path, subprocess_args
    from ffsubsync.speech_transformers import make_subtitle_speech_pipeline

    ffmpeg = ffmpeg_bin_path('ffmpeg', False, ffmpeg_resources_path=ffmpeg_path)
    found = []
    paths = {stream['index']: os.path.join(folder, f"{stream['index']}.srt") for stream in streams}

    def extract(chosen):
        outputs = [arg for stream in chosen
                   for arg in ('-map', f"0:{stream['index']}", '-f', 'srt', '-y', paths[stream['index']])]
        process = subprocess.run([ffmpeg, '-loglevel', 'error', '-nostdin', '-i', video, *outputs],
                                 **subprocess_args(include_stdout=True))
        unread = bool(_READ_ERROR.search(process.stderr))
        return process.returncode == 0 and not unread, unread

    extracted, unread = extract(streams)
    good = streams if extracted else []
    if not extracted and not unread and len(streams) > 1:
        # one bad track makes the others fail too
        for stream in streams:
            extracted, failed = extract([stream])
            unread = unread or failed
            if extracted:
                good.append(stream)
    for stream in good:
        path = paths[stream['index']]
        if not os.path.isfile(path) or not os.path.getsize(path):
            continue
        try:
            pipe = make_subtitle_speech_pipeline().fit(path)
            found.append((pipe.transform(path), stream))
        except Exception as e:
            logging.getLogger(__name__).info('embedded subtitles %s not usable: %s', stream['index'], e)
    return found, bool(good) and not unread


def _choose_audio(streams, preferred_audio=None):
    """Return the audio track in the original language, else the default one, else the first; never a commentary."""
    audio = [s for s in streams if s.get('codec_type') == 'audio'
             and not s.get('disposition', {}).get('comment') and not _COMMENTARY.search(_title(s))]
    return next((s for s in audio if f"a:{s['position']}" == preferred_audio), None) \
        or next((s for s in audio if s.get('disposition', {}).get('default')), audio[0] if audio else None)


def _is_text(stream):
    from ffsubsync.speech_transformers import _BITMAP_SUBTITLE_CODECS

    return stream.get('codec_type') == 'subtitle' and stream.get('codec_name') not in _BITMAP_SUBTITLE_CODECS


def choose_reference(data, read_subtitles, read_audio, preferred_audio=None):
    """Return (speech, stream) of the track that follows the dialogue best.

    The complete embedded subtitles with the most dialogue. Without any, or when they say too little for the length of
    the video, the audio.
    """
    streams = data.get('streams', [])
    subtitles = [s for s in streams if _is_text(s)
                 and not s.get('disposition', {}).get('forced') and not s.get('disposition', {}).get('comment')
                 and not _PARTIAL_SUBTITLES.search(_title(s))]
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


@contextmanager
def _watched_ffmpeg(folder):
    """Yield a function that says if every ffmpeg started inside read the video to the end.

    ffsubsync ignores how the one that reads the audio ends, and asks it to be silent about read errors.
    """
    processes, popen = [], subprocess.Popen
    with open(os.path.join(folder, 'ffmpeg.log'), 'w+b') as log:  # nobody reads a pipe, it would fill up

        class Watched(popen):
            def __init__(self, command, *args, **kwargs):
                if 'fatal' in command:
                    command = ['error' if arg == 'fatal' else arg for arg in command]
                    kwargs['stderr'] = log
                super().__init__(command, *args, **kwargs)
                processes.append(self)

        def read_everything():
            log.seek(0)
            return not any(process.returncode for process in processes) and not _READ_ERROR.search(log.read())

        subprocess.Popen = Watched
        try:
            yield read_everything
        finally:
            subprocess.Popen = popen


def _read_reference(args, options):
    """Write to options['output'] when somebody speaks in the video args.reference."""
    import numpy as np
    from ffsubsync.ffsubsync import make_reference_pipe

    data = _probe(args.reference, args.ffmpeg_path)
    streams = data.get('streams', [])
    folder = os.path.dirname(options['output'])  # Bazarr removes it, also when this process is killed
    complete = True

    def read_audio(stream):
        nonlocal complete
        args.reference_stream = stream if isinstance(stream, str) else f"a:{stream['position']}"
        pipe = make_reference_pipe(args, progress_handler=_on_progress)
        duration = float(data.get('format', {}).get('duration') or 0)
        with _watched_ffmpeg(folder) as read_everything:
            speech = pipe.fit(args.reference).transform(args.reference)
            if not read_everything() or len(speech) / 100 < duration * _MIN_AUDIO:
                complete = False
        return speech

    def read_subtitles(chosen):
        nonlocal complete
        found, whole = _embedded_speech(args.reference, chosen, args.ffmpeg_path, folder)
        complete = complete and whole
        return found

    wanted = args.reference_stream
    if options.get('choose'):
        speech, stream = choose_reference(data, read_subtitles, read_audio, options.get('preferred_audio'))
    else:
        kind = {'a': 'audio', 's': 'subtitle'}[wanted[0]]
        stream = next((s for s in streams if s.get('codec_type') == kind and s['position'] == int(wanted[2:])), None)
        if kind == 'audio':
            speech = read_audio(wanted)
        else:
            found = read_subtitles([stream]) if stream and _is_text(stream) else []
            if found:
                speech = found[0][0]
            else:
                # like ffsubsync: without that track, the audio
                stream = _choose_audio(streams)
                if stream is None:
                    raise ValueError(f'the video has no usable track {wanted} and no audio to use instead')
                speech = read_audio(stream)
    np.save(options['output'], speech)
    return {'source': _describe(stream) if stream else wanted, 'complete': complete}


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
            _emit({'type': 'result', 'result': _read_reference(args, payload['reference'])})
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
