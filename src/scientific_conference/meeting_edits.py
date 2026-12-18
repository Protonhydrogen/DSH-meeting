"""Atomic, versioned meeting edits. Original transcripts and notes stay intact.

The server supplies ``actor`` (human or automation), never the command body.
All edits, the CAS and the retry receipt share one SQLite transaction. Legacy
sources remain live fallbacks until their particular document is edited.
"""
from __future__ import annotations

import copy
from contextlib import nullcontext
import hashlib
import json
import re

from .db import new_id, utc_now
from . import SCHEMA_VERSION

STATE_KEY = 'workspace:state'
COMMAND_PREFIX = 'workspace:command:'
ROLES = {'host', 'speaker', 'questioner', 'unknown'}
TARGETS = {'summary', 'profile', 'references'}
ID_RE = re.compile(r'[A-Za-z0-9_-]{1,120}\Z')


class WorkspaceValidationError(ValueError):
    """Malformed command, source reference or retry payload."""


class WorkspaceConflict(ValueError):
    """A concurrent edit requires reloading before trying a new command."""


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def _read(conn, key, default=None):
    row = conn.execute('SELECT value FROM meta WHERE key=?', (key,)).fetchone()
    if row is None:
        return copy.deepcopy(default)
    try:
        return json.loads(row['value'])
    except (ValueError, TypeError) as exc:
        raise WorkspaceValidationError('Stored workspace data is invalid: ' + key) from exc


def _load(conn):
    return _read(conn, STATE_KEY, {'revision': 0, 'cells': {}})


def _identifier(value, label='ID'):
    if not isinstance(value, str) or not ID_RE.fullmatch(value):
        raise WorkspaceValidationError('Invalid ' + label)
    return value


def _text(value, label, limit, *, empty=True, line=False):
    if not isinstance(value, str) or len(value) > limit or '\x00' in value:
        raise WorkspaceValidationError('Invalid ' + label)
    if not empty and not value.strip():
        raise WorkspaceValidationError(label + ' cannot be empty')
    if line and any(ord(c) < 32 for c in value):
        raise WorkspaceValidationError(label + ' must be one line')
    return value


def _legacy(store, conn):
    from . import speaker_dossier

    note = conn.execute("SELECT content_md,content_json FROM notes WHERE session_id=? "
        "AND mode='session' AND state='active' ORDER BY (agent='dsh_native') DESC,"
        "source_revision DESC,created_utc DESC,rowid DESC LIMIT 1", (store.session_id,)).fetchone()
    summary = note['content_md'] if note else ''
    # Native saves publish the user's Markdown directly; older notes may only
    # have the structured summary body.
    if note and not summary:
        try:
            summary = json.loads(note['content_json']).get('summary', '')
        except (ValueError, AttributeError):
            summary = ''
    profile = speaker_dossier.read_profile(store) or {}
    refs = []
    seen = set()
    for row in conn.execute("SELECT value FROM meta WHERE key LIKE 'assistant:result:%' ORDER BY rowid"):
        try:
            result = json.loads(row['value'])
        except (ValueError, TypeError):
            continue
        if not isinstance(result, dict):
            continue
        for item in result.get('literature_sources') or []:
            if not isinstance(item, dict):
                continue
            title = str(item.get('title') or '')
            url = str(item.get('url') or '')
            identity = url or str(item.get('doi') or '') or title
            if not identity or identity in seen:
                continue
            seen.add(identity)
            refs.append('- ' + title + (' — ' + url if url else ''))
    people = {}
    for row in conn.execute('SELECT speaker_id,display_name,source FROM speaker_map WHERE session_id=?', (store.session_id,)):
        people[row['speaker_id']] = {'speaker_id': row['speaker_id'],
            'name': row['display_name'] or row['speaker_id'],
            'confirmed': row['source'] in {'manual', 'manual_label', 'agenda'}}
    for row in conn.execute('SELECT DISTINCT speaker_id FROM segments WHERE session_id=?', (store.session_id,)):
        sid = row['speaker_id'] or 'speaker_unknown'
        people.setdefault(sid, {'speaker_id': sid, 'name': sid, 'confirmed': False})
    for person in speaker_dossier.read(store):
        sid = person['id']
        people.setdefault(sid, {'speaker_id': sid, 'name': person['name'], 'confirmed': True})
    graph = _read(conn, 'assistant:map')
    return {'documents': {'summary': summary or '', 'profile': profile.get('bio_md') or '',
        'references': '\n'.join(refs)}, 'people': people, 'mind_map': graph}


def _effective(store, conn, data):
    legacy = _legacy(store, conn)
    cells = data['cells']
    docs = {target: {'markdown': legacy['documents'][target], 'revision': 0} for target in TARGETS}
    people = legacy['people']
    assignments = []
    graph = copy.deepcopy(legacy['mind_map'])
    has_map = any(key.startswith('map:') and not cell.get('unset') and cell['value'] is not None for key, cell in cells.items())
    if has_map and not isinstance(graph, dict):
        graph = {'title': '会议导图', 'nodes': []}
    nodes = {n['id']: n for n in (graph or {}).get('nodes', [])}
    for key, cell in cells.items():
        if cell.get('unset'):
            continue
        value = copy.deepcopy(cell['value'])
        if key.startswith('document:') and value is not None:
            docs[key.split(':', 1)[1]] = {'markdown': value, 'revision': cell['revision']}
        elif key.startswith('person:') and value is not None:
            people[key.split(':', 1)[1]] = value
        elif key.startswith('assignment:') and value is not None:
            assignments.append(value)
            sid = value['speaker_id']
            semantic = re.fullmatch(r'semantic_(\d+)', sid)
            name = 'Speaker ' + semantic.group(1) if semantic else sid
            people.setdefault(sid, {'speaker_id': sid, 'name': name, 'confirmed': False})
        elif key.startswith('map:node:'):
            node_id = key[len('map:node:'):]
            if value is None:
                nodes.pop(node_id, None)
            else:
                nodes[node_id] = value
        elif key == 'map:title' and value is not None:
            graph['title'] = value
    if graph is not None:
        graph['nodes'] = list(nodes.values())
    return {'revision': data['revision'], 'documents': docs, 'people': list(people.values()),
        'assignments': sorted(assignments, key=lambda a: (a['revision'], a['id'])), 'mind_map': graph}


def _public(store, conn, data):
    result = _effective(store, conn, data)
    changes = []
    for row in conn.execute('SELECT value FROM meta WHERE key LIKE ? ORDER BY rowid DESC LIMIT 100', (COMMAND_PREFIX + '%',)):
        record = json.loads(row['value'])
        changes.append({key: record[key] for key in ('id', 'change_id', 'operation_id', 'revision', 'actor', 'created_utc', 'operations')})
    result['changes'] = changes
    return result


def state(store):
    """Read a consistent workspace snapshot, with historic data as fallbacks."""
    conn = store.db.conn
    # Read transactions do not acquire the writer lock used by audio/ASR.
    if conn.in_transaction:
        return _public(store, conn, _load(conn))
    conn.execute('BEGIN')
    try:
        result = _public(store, conn, _load(conn))
    finally:
        conn.execute('ROLLBACK')
    return result


def _validate_graph(graph, allowed_ids):
    if graph is None:
        return
    nodes = graph.get('nodes')
    if not isinstance(nodes, list) or len(nodes) > 500:
        raise WorkspaceValidationError('Map exceeds 500 nodes')
    if not nodes:
        return
    by_id = {node['id']: node for node in nodes}
    if sum(node.get('parent_id') is None for node in nodes) != 1:
        raise WorkspaceValidationError('Map must have one root')
    for node in nodes:
        seen = set()
        current = node
        while current is not None:
            if current['id'] in seen:
                raise WorkspaceValidationError('Map cycle')
            seen.add(current['id'])
            parent = current.get('parent_id')
            if parent is not None and parent not in by_id:
                raise WorkspaceValidationError('Map parent does not exist')
            current = by_id.get(parent)
        refs = node.get('source_segment_ids', [])
        if not isinstance(refs, list) or len(refs) > 1000 or any(not isinstance(ref, str) or ref not in allowed_ids for ref in refs):
            raise WorkspaceValidationError('Map source segment does not exist')


def apply(store, command, actor='human', *, validate_source=None, _conn=None):
    """Apply one atomic command; identical retries return the current state.

    Undo refuses resources modified since the selected change, while disjoint
    later changes survive. Automation cannot rename people or replace human
    documents, nodes, titles or assignment intervals. Trusted adapters can
    recheck source evidence with validate_source under the same writer lock.
    """
    if not isinstance(actor, str) or actor not in {'human', 'automation'}:
        raise WorkspaceValidationError('Invalid workspace actor')
    if not isinstance(command, dict):
        raise WorkspaceValidationError('Command must be an object')
    op_id = _identifier(command.get('operation_id'), 'operation_id')
    expected = command.get('expected_revision')
    operations = command.get('operations')
    if type(expected) is not int or expected < 0:
        raise WorkspaceValidationError('expected_revision must be a nonnegative integer')
    if not isinstance(operations, list) or not 1 <= len(operations) <= 500 or any(not isinstance(op, dict) for op in operations):
        raise WorkspaceValidationError('Command requires 1–500 operations')
    try:
        fingerprint = hashlib.sha256(_json({'actor': actor, 'operations': operations}).encode()).hexdigest()
    except (ValueError, TypeError) as exc:
        raise WorkspaceValidationError('Command is not valid JSON') from exc
    with (store.db.tx() if _conn is None else nullcontext(_conn)) as conn:
        data = _load(conn)
        prior = _read(conn, COMMAND_PREFIX + op_id)
        if prior is not None:
            if prior['fingerprint'] != fingerprint:
                raise WorkspaceValidationError('operation_id already used with different content')
            result = _public(store, conn, data)
            result['result'] = {**prior['result'], 'replayed': True}
            return result
        if validate_source is not None:
            validate_source()
        if data['revision'] != expected:
            raise WorkspaceConflict('Workspace changed; reload before saving')
        revision = expected + 1
        before = {}
        protected_nodes = set()
        protected_assignments = set()
        cells = data['cells']

        def put(key, value, *, unset=False):
            if key not in before:
                before[key] = copy.deepcopy(cells.get(key))
            cells[key] = {'value': copy.deepcopy(value), 'revision': revision, 'actor': actor, 'unset': unset}

        sources = {r['segment_id']: dict(r) for r in conn.execute(
            'SELECT segment_id,start_ms,end_ms,speaker_id,superseded_by FROM segments WHERE session_id=?', (store.session_id,))}
        active_ids = {sid for sid, row in sources.items() if row['superseded_by'] is None}
        for index, operation in enumerate(operations):
            kind = operation.get('type')
            if kind == 'document.set':
                target = operation.get('target')
                if not isinstance(target, str) or target not in TARGETS:
                    raise WorkspaceValidationError('Invalid document target')
                markdown = _text(operation.get('markdown'), 'Markdown', 1_000_000)
                old = cells.get('document:' + target)
                if actor == 'automation' and old and old.get('actor') == 'human':
                    raise WorkspaceConflict('Human document is protected')
                put('document:' + target, markdown)
            elif kind == 'person.rename':
                if actor != 'human':
                    raise WorkspaceValidationError('Automation cannot confirm a person identity')
                sid = _identifier(operation.get('speaker_id'), 'speaker_id')
                if sid in {'unknown', 'speaker_unknown'}:
                    raise WorkspaceValidationError('Assign a specific speaker before naming it')
                name = _text(operation.get('name'), 'Name', 120, empty=False, line=True).strip()
                put('person:' + sid, {'speaker_id': sid, 'name': name, 'confirmed': True})
            elif kind == 'assignment.set':
                sid = _identifier(operation.get('speaker_id'), 'speaker_id')
                role = operation.get('role', 'unknown')
                if not isinstance(role, str) or role not in ROLES:
                    raise WorkspaceValidationError('Invalid role')
                has_ids = 'segment_ids' in operation
                has_time = 'start_ms' in operation or 'end_ms' in operation
                if has_ids == has_time:
                    raise WorkspaceValidationError('Choose segment_ids OR a time interval')
                assignment = {'id': op_id + '_' + str(index), 'speaker_id': sid, 'role': role,
                    'revision': revision, 'actor': actor, 'confirmed': actor == 'human', 'order': index}
                if has_ids:
                    ids = operation['segment_ids']
                    if not isinstance(ids, list) or not 1 <= len(ids) <= 100000 or any(not isinstance(x, str) or x not in active_ids for x in ids):
                        raise WorkspaceValidationError('Assignment source segment does not exist or is superseded')
                    assignment['segment_ids'] = list(dict.fromkeys(ids))
                else:
                    start, end = operation.get('start_ms'), operation.get('end_ms')
                    if type(start) is not int or type(end) is not int or start < 0 or end <= start:
                        raise WorkspaceValidationError('Invalid assignment interval')
                    ids = [key for key, source in sources.items() if key in active_ids and source['start_ms'] < end and source['end_ms'] > start]
                    if not ids:
                        raise WorkspaceValidationError('Assignment interval contains no source segments')
                    assignment.update(start_ms=start, end_ms=end)
                if actor == 'automation':
                    for old in _effective(store, conn, data)['assignments']:
                        if old['actor'] == 'human' and any(_overlap(old, sources[x]) for x in ids):
                            protected_assignments.add(old['id'])
                put('assignment:' + assignment['id'], assignment)
            elif kind == 'map.patch':
                effective = _effective(store, conn, data)
                graph = effective['mind_map'] or {'title': '会议导图', 'nodes': []}
                existing = {node['id']: node for node in graph.get('nodes', [])}
                updates = operation.get('nodes', [])
                removed = operation.get('remove_ids', [])
                if not isinstance(updates, list) or not isinstance(removed, list) or len(updates) > 500 or len(removed) > 500:
                    raise WorkspaceValidationError('Invalid map patch')
                update_ids = set()
                for candidate in updates:
                    if not isinstance(candidate, dict):
                        raise WorkspaceValidationError('Invalid map node')
                    node_id = _identifier(candidate.get('id'), 'node ID')
                    if node_id in update_ids:
                        raise WorkspaceValidationError('Duplicate map node')
                    update_ids.add(node_id)
                    old = existing.get(node_id, {})
                    if actor == 'automation' and old.get('manual'):
                        protected_nodes.add(node_id)
                        continue
                    node = {**old, **copy.deepcopy(candidate)}
                    node['label'] = _text(node.get('label'), 'Node label', 500, empty=False)
                    node['detail'] = _text(node.get('detail', ''), 'Node detail', 20000)
                    parent = node.get('parent_id')
                    if parent is not None:
                        _identifier(parent, 'parent ID')
                    node['parent_id'] = parent
                    node.setdefault('source_segment_ids', [])
                    node.update(manual=actor == 'human', revision=revision)
                    put('map:node:' + node_id, node)
                for node_id in removed:
                    _identifier(node_id, 'removed node ID')
                    if node_id in update_ids:
                        raise WorkspaceValidationError('Cannot update and remove the same node')
                    if actor == 'automation' and existing.get(node_id, {}).get('manual'):
                        protected_nodes.add(node_id)
                    else:
                        put('map:node:' + node_id, None)
                if 'title' in operation:
                    title = _text(operation['title'], 'Map title', 500, empty=False)
                    old_title = cells.get('map:title')
                    if not (actor == 'automation' and old_title and old_title.get('actor') == 'human'):
                        put('map:title', title)
            elif kind == 'undo':
                if actor != 'human':
                    raise WorkspaceValidationError('Automation cannot undo human work')
                change_id = _identifier(operation.get('change_id'), 'change_id')
                record = _read(conn, COMMAND_PREFIX + change_id)
                if record is None:
                    raise WorkspaceValidationError('Change does not exist')
                for key in record['before']:
                    if cells.get(key, {}).get('revision') != record['revision']:
                        raise WorkspaceConflict('A later edit changed this target; undo refused')
                for key, old_cell in record['before'].items():
                    put(key, old_cell['value'] if old_cell else None, unset=not old_cell or old_cell.get('unset', False))
            else:
                raise WorkspaceValidationError('Unsupported workspace operation')
        _validate_graph(_effective(store, conn, data)['mind_map'], set(sources))
        data['revision'] = revision
        receipt = {'operation_id': op_id, 'change_id': op_id, 'revision': revision, 'replayed': False,
            'protected_node_ids': sorted(protected_nodes), 'protected_assignment_ids': sorted(protected_assignments)}
        record = {'id': op_id, 'change_id': op_id, 'operation_id': op_id, 'revision': revision,
            'actor': actor, 'created_utc': utc_now(), 'operations': operations,
            'fingerprint': fingerprint, 'before': before, 'result': receipt}
        conn.execute('INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', (STATE_KEY, _json(data)))
        conn.execute('INSERT INTO meta(key,value) VALUES (?,?)', (COMMAND_PREFIX + op_id, _json(record)))
        # Publish within the same transaction; clients can discover refreshes
        # without relying on an in-memory worker or browser being open.
        if any(key.startswith(('person:', 'assignment:')) for key in before):
            from .review_layers import bump
            bump(conn)
        seq = conn.execute('SELECT COALESCE(MAX(seq),0)+1 FROM events WHERE session_id=?', (store.session_id,)).fetchone()[0]
        event_id = new_id('evt')
        envelope = {'schema_version': SCHEMA_VERSION, 'session_id': store.session_id,
            'seq': seq, 'event_id': event_id, 'type': 'workspace.changed',
            'created_utc': record['created_utc'], 'revision': revision, 'change_id': op_id, 'actor': actor}
        conn.execute('INSERT INTO events(session_id,seq,event_id,type,payload,dedupe_key,created_utc) VALUES (?,?,?,?,?,?,?)',
            (store.session_id, seq, event_id, 'workspace.changed', _json(envelope), 'workspace:' + op_id, record['created_utc']))
        result = _public(store, conn, data)
        result['result'] = receipt
        return result


def _overlap(assignment, segment):
    if 'segment_ids' in assignment:
        return segment['segment_id'] in assignment['segment_ids']
    return assignment['start_ms'] < segment['end_ms'] and assignment['end_ms'] > segment['start_ms']


def project_segments(store, segments):
    """Return copied source rows plus complete interval-level display mappings.

    Partial assignments never invent words or alter source identity. Consumers
    can render ``assignment_ranges`` (including unassigned gaps) against the
    original segment; full uniform assignments also get effective_* fields.
    Human intervals take priority over automation regardless of arrival order.
    """
    workspace = state(store)
    people = {person['speaker_id']: person for person in workspace['people']}
    result = []
    for original in segments:
        segment = copy.deepcopy(dict(original))
        start, end = segment['start_ms'], segment['end_ms']
        relevant = [item for item in workspace['assignments'] if _overlap(item, segment)]
        relevant.sort(key=lambda item: (item['actor'] == 'human', item['revision'], item.get('order', 0)))
        points = {start, end}
        for item in relevant:
            if 'start_ms' in item:
                points.update((max(start, item['start_ms']), min(end, item['end_ms'])))
        points = sorted(points)
        base_sid = segment.get('speaker_id') or 'speaker_unknown'
        ranges = []
        for left, right in zip(points, points[1:]):
            selected = next((item for item in reversed(relevant) if 'segment_ids' in item or
                item['start_ms'] <= left and item['end_ms'] >= right), None)
            # A prior manual speaker head confirms identity, not per-turn role.
            legacy_identity = selected and selected['actor'] == 'automation' and segment.get('speaker_source') == 'manual'
            sid = selected['speaker_id'] if selected else base_sid
            if legacy_identity:
                sid = base_sid
            person = people.get(sid, {})
            item = {'start_ms': left, 'end_ms': right, 'speaker_id': sid,
                'speaker_name': person.get('name') or segment.get('speaker_name') or sid,
                'role': selected['role'] if selected else segment.get('effective_role', 'unknown'),
                'confirmed': selected['confirmed'] if selected else False,
                'assignment_id': selected['id'] if selected else None}
            ranges.append(item)
        signatures = {(item['speaker_id'], item['role']) for item in ranges}
        if len(signatures) == 1:
            sid, role = next(iter(signatures))
        else:
            sid, role = base_sid, 'unknown'
            segment['speaker_boundary'] = True
        segment.update(effective_speaker_id=sid, effective_speaker_name=people.get(sid, {}).get('name') or segment.get('speaker_name') or sid,
            effective_role=role, assignment_ranges=ranges)
        result.append(segment)
    return result
