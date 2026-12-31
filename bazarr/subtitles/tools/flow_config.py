# coding=utf-8
"""
Subtitle flow configuration: which steps run, in which order and what each one waits for.

Every function takes an optional ``flow`` mapping shaped like the ``flow`` settings section (``order``,
``<step>_enabled``, ``<step>_wait_for``) and reads the global settings when it is omitted.
"""
from dataclasses import dataclass

from app.config import FLOW_DEFAULT_ENABLED, FLOW_DEFAULT_WAIT_FOR, FLOW_STEPS, settings

STEPS = FLOW_STEPS
# The only dependency that is not a step: the timing sync of the subtitle the step would consume
SYNC = 'sync'
STEP_LABELS = {'existing': 'Existing subtitles', 'search': 'Search', 'translate': 'Translate',
               'audio': 'Generate from audio'}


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


def normalize(flow=None):
    """
    Cleaned flow configuration.

    Unknown steps and dependencies are dropped and missing steps appended in default order. The first enabled step
    has no dependencies, whatever is stored for it.
    """
    flow = settings.flow if flow is None else flow

    order = _known_values(flow.get('order'), STEPS)
    order += tuple(step for step in STEPS if step not in order)
    enabled = {step: bool(flow.get(f'{step}_enabled', FLOW_DEFAULT_ENABLED[step])) for step in STEPS}

    wait_for = {}
    for step in STEPS:
        value = flow.get(f'{step}_wait_for')
        if value is None:
            value = FLOW_DEFAULT_WAIT_FOR[step]
        wait_for[step] = _known_values(value, [other for other in STEPS if other != step] + [SYNC])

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


def effective_order(flow=None):
    """Enabled steps in the order they run. Steps caught in a cycle (hand-edited file) keep their configured order."""
    ordered, cyclic = _sort_steps(normalize(flow))
    return ordered + cyclic


def _ignored_value_errors(flow, keys):
    """Errors for the list values of ``keys`` that ``normalize`` would silently drop."""
    errors = []
    if 'order' in keys:
        order = list(flow.get('order') or ())
        if any(step not in STEPS for step in order) or len(set(order)) != len(order):
            errors.append(f"Subtitle flow: the order may only list each of these steps once: {', '.join(STEPS)}.")
    for step in STEPS:
        if f'{step}_wait_for' in keys:
            allowed = [other for other in STEPS if other != step] + [SYNC]
            if any(value not in allowed for value in flow.get(f'{step}_wait_for') or ()):
                errors.append(f"Subtitle flow: {STEP_LABELS[step]} may only wait for: {', '.join(allowed)}.")
    return errors


def validation_errors(flow=None, saved_keys=()):
    """
    Human-readable errors of a flow configuration; empty when it is valid.

    The values of ``saved_keys`` must also be free of anything ``normalize`` would drop. Other keys stay tolerated,
    as they may have been hand-edited.
    """
    flow = settings.flow if flow is None else flow
    errors = _ignored_value_errors(flow, saved_keys)
    if errors:
        return errors

    config = normalize(flow)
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


def audio_enabled(flow=None):
    """Whether the flow may generate subtitles from audio."""
    return normalize(flow).enabled['audio']


def waits_for_sync(step, flow=None):
    """Whether ``step`` is held while a timing sync of the subtitle it consumes is running or pending."""
    return SYNC in normalize(flow).wait_for[step]
