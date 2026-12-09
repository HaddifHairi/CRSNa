import React, { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@govtechmy/myds-react/button';
import { nodeSites } from '../nodes.mjs';
import { EscalationDetails, IncidentHistory, useEscalations } from './escalation-controls.jsx';
import './alerts.css';

const alertTypes = {
  distress_like_sound: ['Possible scream or shout', '#aa2969'],
  impact_sound: ['Possible crash or abrupt impact', '#bb432e'],
  traffic_sound: ['Possible traffic sound', '#087783'],
  acoustic_incident: ['Possible acoustic incident', '#426a9f'],
};
const cueColors = {
  speech: '#426a9f', raised: '#7c3bab', scream: '#aa2969', grunt: '#944921',
  impact: '#bb432e', blast: '#a32e48', glass: '#237ba3', skid: '#846010',
  vehicle: '#237259', traffic: '#547435', horn: '#087783', siren: '#6c55a3',
};
const previewLimit = 5;
const telemetry = '/api/staff/telemetry';
const locations = new Map(nodeSites.map(({ id, location }) => [id, location]));
const seconds = ms => (ms / 1000).toFixed(1) + ' s';
const timeLabel = date => new Date(date).toLocaleTimeString();

function toAlerts(events) {
  return events.filter(event => alertTypes[event.event_type]).map(event => {
    const [reason, color] = alertTypes[event.event_type];
    return { id: event.node_id + '/' + event.event_id, nodeId: event.node_id, location: locations.get(event.node_id),
      eventId: event.event_id, time: event.timestamp ?? event.receivedAt, reason: event.reason ?? reason, color,
      cues: event.cues ?? [{ id: 0, name: event.label ?? reason, start: 0,
        end: event.duration_ms }], supports: event.supports ?? [],
      priority: event.priority,
      hasAudio: event.hasAudio, peaks: event.waveform, duration: event.duration_ms,
      recordingPending: event.recording_pending, receivedAt: event.receivedAt };
  }).sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || b.id.localeCompare(a.id));
}

function Evidence({ row }) {
  const peaks = row.peaks ?? [];
  const maximum = Math.max(1, ...peaks);
  const [error, setError] = useState(false);
  const [recordingOverdue, setRecordingOverdue] = useState(false);
  useEffect(() => {
    if (!row.recordingPending) return;
    const remaining = Date.parse(row.receivedAt) + 40_000 - Date.now();
    const timer = setTimeout(() => setRecordingOverdue(true), remaining);
    return () => clearTimeout(timer);
  }, [row.recordingPending, row.receivedAt]);
  const recording = row.recordingPending && !recordingOverdue;
  const url = `${telemetry}/audio/${encodeURIComponent(row.nodeId)}/${encodeURIComponent(row.eventId)}`;
  return <section className="alert-evidence" aria-label="Selected alert recording">
    <h3>{row.reason}</h3>
    {row.location && <p className="alert-location">{row.location}</p>}
    {row.hasAudio && !error
      ? <audio className="event-player" aria-label="Replay captured event" controls preload="metadata" src={url}
          onError={() => setError(true)} />
      : <p className="event-player-status" role="status">
        {recording ? 'Replay not ready' : 'Replay unavailable'}
      </p>}
    {(peaks.length > 0 || row.recordingPending) && <figure className="cue-timeline">
      {peaks.length > 0 && <>
        <figcaption><small>{seconds(row.duration)}</small></figcaption>
        <div className="cue-wave" aria-hidden="true">
          {peaks.map((peak, index) => {
            const time = (index + 0.5) * row.duration / peaks.length;
            const active = row.cues.filter(cue => cue.start <= time && time < cue.end);
            const colors = [...new Set(active.map(cue => cueColors[cue.kind] ?? row.color))];
            const background = colors.length > 1 ? `linear-gradient(to bottom, ${colors.join(', ')})`
              : colors[0] ?? '#8897ab';
            return <i key={index} style={{ height: Math.sqrt(peak / maximum) * 94 + '%', background }} />;
          })}
        </div>
        <div className="cue-axis" aria-hidden="true"><span>0 s</span><span>{seconds(row.duration / 2)}</span><span>{seconds(row.duration)}</span></div>
      </>}
      <ol className="cue-legend" aria-label="Detected sounds and times">
        {row.cues.map(cue => <li key={cue.id} style={{ '--cue-color': cueColors[cue.kind] ?? row.color }}>
          <i aria-hidden="true" />
          <div><strong>{cue.name}</strong><small>{seconds(cue.start)}–{seconds(cue.end)}
            {cue.label && ' · ' + cue.label}{row.supports.includes(cue.id) && ' · Rule cue'}</small></div>
        </li>)}
      </ol>
    </figure>}
  </section>;
}

function AlertTable({ rows, selectedId, onSelect, onNode, incidents, pending, escalate }) {
  return <div className="staff-table"><table>
    <thead><tr><th scope="col">Time</th><th scope="col">Node</th><th scope="col">Priority</th>
      <th scope="col">Possible event</th>{escalate && <th scope="col">Escalation</th>}</tr></thead>
    <tbody>{rows.map(row => {
      const incident = incidents.get(row.id);
      return <tr key={row.id} className="alert-row" data-priority={row.priority ? 'high' : 'review'}>
        <td>{timeLabel(row.time)}</td>
        <td>{onNode ? <button type="button" className="staff-link" onClick={() => onNode(row.nodeId)}>{row.nodeId}</button> : row.nodeId}</td>
        <td><span className="alert-priority">{row.priority ? 'High' : 'Review'}</span></td>
        <td><button type="button" className="alert-timeline-button" aria-pressed={row.id === selectedId} onClick={() => onSelect(row)}>{row.reason}</button></td>
        {escalate && <td>{incident ? <span className="staff-incident-ref">
          <span className="staff-incident-status">{incident.status}</span><small>{incident.id}</small>
        </span> : <Button variant="default-outline" size="small" disabled={Boolean(pending)} onClick={() => escalate(row)}>
          {pending === row.id ? 'Saving…' : 'Record escalation'}
        </Button>}</td>}
      </tr>;
    })}</tbody>
  </table></div>;
}

export function FleetAlerts({ events, onNode, nodeId, priorityOnly = false, statusMessage }) {
  const rows = toAlerts(events).filter(row => !priorityOnly || row.priority);
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const dialog = useRef(null);
  const heading = useId();
  const evidence = rows.find(row => row.id === selected?.id) ?? (priorityOnly ? null : selected) ?? rows[0];
  const { incidents, confirmation, setConfirmation, pending, error, escalate } = useEscalations(!priorityOnly);
  const table = { selectedId: evidence?.id, onNode, incidents: new Map(incidents.map(i => [i.alertId, i])),
    pending, escalate: priorityOnly ? undefined : escalate };

  async function openHistory() {
    setHistory(null);
    setHistoryError('');
    dialog.current.showModal();
    try {
      const response = await fetch(telemetry + '/alerts' + (nodeId ? '?node=' + encodeURIComponent(nodeId) : ''));
      if (!response.ok) throw new Error();
      setHistory(toAlerts(await response.json()));
    } catch {
      setHistoryError('Alert history is unavailable.');
    }
  }

  const alertTable = rows.length ? <AlertTable {...table} rows={rows.slice(0, previewLimit)} onSelect={setSelected} />
    : <p className="staff-empty" role={statusMessage ? 'status' : undefined}>{statusMessage ??
      (priorityOnly ? 'No priority alerts' : 'No alerts')}</p>;
  const alertEvidence = evidence && <Evidence key={evidence.id} row={evidence} />;

  return <section className="staff-chart staff-alerts" aria-labelledby={heading}>
    <header className="map-heading"><h2 id={heading}>{priorityOnly ? 'Priority alerts' : 'Alerts'}</h2>{!priorityOnly && rows.length > 0 &&
      <Button variant="default-outline" onClick={openHistory}>View all</Button>}</header>
    {priorityOnly ? <>
      {statusMessage && rows.length > 0 && <p role="status">{statusMessage}</p>}
      {alertTable}{alertEvidence}
    </> : <>
      {alertEvidence}
      {error && <p role="alert" className="staff-error">{error}</p>}
      {alertTable}
      <IncidentHistory incidents={nodeId ? incidents.filter(item => item.nodeId === nodeId) : incidents} />
      <EscalationDetails incident={confirmation} onClose={() => setConfirmation(null)} />
      <dialog ref={dialog} className="staff-alerts-dialog" aria-labelledby={heading + '-history'}>
        <header className="map-heading"><h2 id={heading + '-history'}>All alerts</h2>
          <Button variant="default-outline" onClick={() => dialog.current.close()}>Close</Button></header>
        {history ? <AlertTable {...table} rows={history} onSelect={row => { setSelected(row); dialog.current.close(); }} />
          : <p role="status">{historyError || 'Loading alert history…'}</p>}
      </dialog>
    </>}
  </section>;
}
