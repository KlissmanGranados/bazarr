# coding=utf-8
"""
Subtitle flow configuration: which steps run, in which order and what each one waits for.

The steps are split in two groups, Obtain and Process, each with its own order (``obtain_order``,
``process_order``). Every function takes an optional ``flow`` mapping shaped like the ``flow`` settings section
(those two orders, ``<step>_enabled``, ``<step>_wait_for``) and reads the global settings when it is omitted.
"""
from dataclasses import dataclass

from app.config import FLOW_DEFAULT_ENABLED, FLOW_DEFAULT_WAIT_FOR, FLOW_GROUPS, settings

GROUPS = FLOW_GROUPS
GROUP_LABELS = {'obtain': 'Obtain', 'process': 'Process'}
# The timing sync step, which also holds a translation while its source is being synchronized
SYNC = 'sync'
STEP_LABELS = {'existing': 'Existing subtitles', 'search': 'Search online', 'translate': 'Translate',
               'audio': 'Generate from audio', 'sync': 'Timing sync', 'fixes': 'Fixes'}
# Saving any of these keys makes the group be validated
_GROUP_SAVE_KEYS = {
    group: frozenset({f'{group}_order'} | {f'{step}_{suffix}' for step in steps
                                           for suffix in ('enabled', 'wait_for')})
    for group, steps in FLOW_GROUPS.items()
}


@dataclass(frozen=True)
class FlowConfig:
    order: tuple
    enabled: dict
    wait_for: dict


def _known_values(value, known):
    """Known items of a list setting, without duplicates and in their given order."""
    if isinstance(value, str):
        value = [value]
    return tuple(dict.fromkeys(item for item in value or () if item in known))


def normalize_group(group, flow=None):
    """
    Cleaned configuration of one group (``obtain`` or ``process``).

    Unknown steps and dependencies, those on steps of the other group included, are dropped and missing steps
    appended in default order. The first enabled step has no dependencies, whatever is stored for it.
    """
    flow = settings.flow if flow is None else flow
    steps = GROUPS[group]

    order = _known_values(flow.get(f'{group}_order'), steps)
    order += tuple(step for step in steps if step not in order)
    enabled = {step: bool(flow.get(f'{step}_enabled', FLOW_DEFAULT_ENABLED[step])) for step in steps}

    wait_for = {}
    for step in steps:
        value = flow.get(f'{step}_wait_for')
        if value is None:
            value = FLOW_DEFAULT_WAIT_FOR[step]
        wait_for[step] = _known_values(value, [other for other in steps if other != step])

    first = next((step for step in order if enabled[step]), None)
    if first:
        wait_for[first] = ()

    return FlowConfig(order=order, enabled=enabled, wait_for=wait_for)


def _sort_steps(config):
    """
    Order the enabled steps so each one comes after the enabled steps it waits for, keeping the configured order
    wherever no dependency forces a change.

    :return: (ordered steps, steps that cannot be ordered because of a cycle)
    """
    pending = [step for step in config.order if config.enabled[step]]
    ordered = []
    while pending:
        ready = next((step for step in pending if not set(config.wait_for[step]) & set(pending)), None)
        if ready is None:
            break
        pending.remove(ready)
        ordered.append(ready)
    return ordered, pending


def effective_group_order(group, flow=None):
    """
    Enabled steps of a group in the order they run. Steps caught in a cycle (hand-edited file) keep their
    configured order.
    """
    ordered, cyclic = _sort_steps(normalize_group(group, flow))
    return ordered + cyclic


def _cycle_errors(config):
    _, cyclic = _sort_steps(config)
    if not cyclic:
        return []

    # Every step left over waits for another one left over, so following them always closes a cycle
    path = [cyclic[0]]
    while path[-1] not in path[:-1]:
        path.append(next(step for step in config.wait_for[path[-1]] if step in cyclic))
    cycle = path[path.index(path[-1]):]

    return [f"Subtitle flow: circular dependency ({' -> '.join(STEP_LABELS[step] for step in cycle)}, "
            "where each step waits for the next one)."]


def _ignored_value_errors(group, flow, keys):
    """Errors for the values of ``keys`` that ``normalize_group`` would drop or add."""
    errors = []
    steps = GROUPS[group]
    if f'{group}_order' in keys:
        if sorted(map(str, flow.get(f'{group}_order') or ())) != sorted(steps):
            errors.append(f"Subtitle flow: the order of {GROUP_LABELS[group]} must list each of these steps once: "
                          f"{', '.join(steps)}.")
    for step in steps:
        if f'{step}_wait_for' in keys:
            allowed = [other for other in steps if other != step]
            if any(value not in allowed for value in flow.get(f'{step}_wait_for') or ()):
                errors.append(f"Subtitle flow: {STEP_LABELS[step]} may only wait for: {', '.join(allowed)}.")
    return errors


def group_validation_errors(group, flow=None, saved_keys=()):
    """
    Human-readable errors of one group; empty when it is valid.

    The values of ``saved_keys`` must also hold nothing ``normalize_group`` would change. Other keys stay
    tolerated, as they may have been hand-edited.
    """
    flow = settings.flow if flow is None else flow
    return _ignored_value_errors(group, flow, saved_keys) or _cycle_errors(normalize_group(group, flow))


def saved_groups_errors(flow=None, saved_keys=()):
    """Errors of the groups that a save of ``saved_keys`` has to validate."""
    return [error for group, keys in _GROUP_SAVE_KEYS.items() if keys.intersection(saved_keys)
            for error in group_validation_errors(group, flow, saved_keys)]


def audio_enabled(flow=None):
    """Whether the flow may generate subtitles from audio."""
    return normalize_group('obtain', flow).enabled['audio']


def holds_translation_for_sync(flow=None):
    """
    Whether a translation is held while a timing sync of its source is running or pending.

    A download is synchronized whether or not the Timing sync step is on, so what Translate waits for is read as
    stored. A Translate step ordered before an enabled Timing sync is the first one and waits for nothing.
    """
    flow = settings.flow if flow is None else flow
    process = effective_group_order('process', flow)
    if SYNC in process and process[0] == 'translate':
        return False
    value = flow.get('translate_wait_for')
    if value is None:
        value = FLOW_DEFAULT_WAIT_FOR['translate']
    return SYNC in _known_values(value, (SYNC,))
