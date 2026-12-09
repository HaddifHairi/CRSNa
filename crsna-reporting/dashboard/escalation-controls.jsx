import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@govtechmy/myds-react/button';
import { escalateAlert, escalationChannel, readEscalations } from './escalations.mjs';

const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function useEscalations(enabled) {
  const [incidents, setIncidents] = useState([]);
  const [confirmation, setConfirmation] = useState(null);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const channel = useRef(null);
  const active = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    active.current = true;
    let current = true;
    const refresh = async () => {
      try {
        const rows = await readEscalations();
        if (current) setIncidents(rows);
      } catch {
        if (current) setError('Incident history is unavailable.');
      }
    };
    const updates = new BroadcastChannel(escalationChannel);
    channel.current = updates;
    updates.onmessage = refresh;
    refresh();
    return () => {
      current = false;
      active.current = false;
      channel.current = null;
      updates.close();
    };
  }, [enabled]);

  async function escalate(alert) {
    setPending(alert.id);
    setError('');
    try {
      const incident = await escalateAlert(alert);
      channel.current?.postMessage('changed');
      if (!active.current) return;
      setIncidents(items => [incident, ...items.filter(item => item.alertId !== alert.id)]);
      setConfirmation(incident);
    } catch {
      if (active.current) setError('Couldn’t save this escalation. Try again.');
    } finally {
      if (active.current) setPending(null);
    }
  }

  return { incidents, confirmation, setConfirmation, pending, error, escalate };
}

export function EscalationDetails({ incident, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    if (incident && !dialog.current.open) dialog.current.showModal();
  }, [incident]);

  return <dialog ref={dialog} className="staff-escalation-dialog" onClose={onClose}
    aria-labelledby="escalation-heading">
    {incident && <>
      <h3 id="escalation-heading">Escalation recorded</h3>
      <dl>
        <dt>Incident ID</dt><dd>{incident.id}</dd>
        <dt>Status</dt><dd>{incident.status}</dd>
        <dt>Recorded at</dt><dd>{dateLabel.format(incident.reportedAt)}</dd>
      </dl>
      <Button variant="primary-fill" onClick={() => dialog.current.close()}>Done</Button>
    </>}
  </dialog>;
}

export function IncidentHistory({ incidents }) {
  if (!incidents.length) return null;
  return <details className="staff-incident-history">
    <summary>Escalated incidents ({incidents.length})</summary>
    <div className="staff-table"><table>
      <thead><tr><th>Incident ID</th><th>Event</th><th>Node</th><th>Priority</th><th>Status</th><th>Recorded at</th></tr></thead>
      <tbody>{incidents.map(incident => <tr key={incident.alertId}>
        <td>{incident.id}</td><td>{incident.title}</td><td>{incident.nodeId ?? '—'}</td><td>{incident.priority}</td>
        <td><span className="staff-incident-status">{incident.status}</span></td>
        <td>{dateLabel.format(incident.reportedAt)}</td>
      </tr>)}</tbody>
    </table></div>
  </details>;
}
