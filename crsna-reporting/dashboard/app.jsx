import React, { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@govtechmy/myds-react/button';
import '@govtechmy/myds-style/full.css';
import { categories } from '../reports.mjs';
import { staffOperator, reportStatuses as statuses } from '../staff.mjs';
import { nodeSites } from '../nodes.mjs';
import { FleetMap } from './fleet-map.jsx';
import { FleetAlerts } from './alerts.jsx';
import { onPages, requestApi, sitePath } from '../app-endpoints.mjs';
import '../ui.css';
import './dashboard.css';

const api = '/api/staff/reports';
const hasNodeTelemetry = !onPages && import.meta.env.MODE !== 'site';
const nodes = nodeSites.map(({ location, ...node }) => ({ ...node, site: location }));
const date = value => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const actionLabels = { note: 'Add internal note', edit: 'Edit details', assign: 'Assign to me', start: 'Start work', resolve: 'Resolve', close: 'Close report', duplicate: 'Mark duplicate', reopen: 'Reopen' };
const prompts = { note: 'Internal note', edit: 'Issue location', resolve: 'Resolution note', close: 'Closure reason', duplicate: 'Original report reference', reopen: 'Reopening reason' };

async function request(path = '', body) {
  const response = await requestApi(api + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(response.status === 409 ? 'This action could not be applied. Check the report details and try again.' : 'Couldn’t load or save the report. Try again.');
  return response.json();
}

function Select({ label, value, onChange, choices }) {
  return <label className="dash-control">{label}
    <select value={value} onChange={event => onChange(event.target.value)}>
      {choices.map(option => <option key={option}>{option}</option>)}
    </select>
  </label>;
}

function Status({ value }) {
  return <span className="dash-status"><i data-status={value} />{value}</span>;
}

function useFleet() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!hasNodeTelemetry) return;
    const stream = new EventSource('/api/staff/telemetry/stream');
    stream.onmessage = event => {
      setData(JSON.parse(event.data));
      setError(false);
    };
    const onError = () => setError(true);
    stream.onerror = onError;
    stream.addEventListener('unavailable', onError);
    return () => stream.close();
  }, []);

  return {
    data,
    events: Object.values(data ?? {}).flatMap(node => node.events),
    statusMessage: error ? 'Couldn’t refresh fleet.' : data ? null : 'Loading fleet…',
  };
}

function App({ onSignOut, staffSessionError }) {
  const [view, setView] = useState(() => new URLSearchParams(location.search).get('view') === 'fleet' ? 'Fleet' : 'Overview');
  const [reports, setReports] = useState(null);
  const [report, setReport] = useState(null);
  const [node, setNode] = useState(null);
  const [status, setStatus] = useState('New');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All categories');
  const [origin, setOrigin] = useState('All nodes');
  const [owner, setOwner] = useState('Anyone');
  const [period, setPeriod] = useState('All time');
  const [ascending, setAscending] = useState(false);
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const contentPane = useRef(null);
  const fleet = useFleet();

  useEffect(() => {
    contentPane.current?.scrollTo({ top: 0 });
  }, [view, report?.id, node?.id]);

  const refresh = useCallback(async () => {
    try { setReports(await request()); setError(''); }
    catch (err) { setError(err.message); }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 5000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [refresh]);

  async function open(id) {
    setLoading(true);
    setError('');
    try { setReport(await request('/' + id)); setView('Reports'); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  function go(next) {
    setView(next);
    setReport(null);
    setNode(null);
  }

  function openNode(id) {
    go('Fleet');
    setNode(nodes.find(item => item.id === id) ?? null);
  }

  function viewReports(id, reportCategory = 'All categories') {
    go('Reports');
    setOrigin(id);
    setStatus('All');
    setQuery('');
    setCategory(reportCategory);
    setOwner('Anyone');
    setPage(0);
  }

  function resetFilters() {
    setCategory('All categories'); setOrigin('All nodes'); setOwner('Anyone'); setPeriod('All time'); setPage(0);
  }

  function openAllReports() {
    resetFilters();
    setStatus('All');
    setQuery('');
    go('Reports');
  }

  const withinPeriod = row => period === 'All time' || Date.now() - Date.parse(row.submittedAt) <= Number(period.split(' ')[1]) * 86400000;
  const all = reports ?? [];
  const matches = all.filter(row => withinPeriod(row)
    && (status === 'All' || row.status === status)
    && (category === 'All categories' || row.category === category)
    && (origin === 'All nodes' || (row.node ?? 'No node') === origin)
    && (owner === 'Anyone' || (row.owner ?? 'Unassigned') === owner)
    && [row.id, row.description, row.location].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  if (ascending) matches.reverse();
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(matches.length / 15) - 1));

  return <div className="staff-shell">
    <aside className="staff-nav">
      <a className="staff-logo" href={sitePath('dashboard/')}><img className="crsna-mark" src={sitePath('logo.svg')} alt="" width="26" height="26" />CRSNa</a>
      <nav aria-label="Dashboard">
        {['Overview', 'Fleet', 'Reports'].map(item => <button key={item} type="button" aria-current={view === item || (view === 'Trends' && item === 'Reports') ? 'page' : undefined} onClick={() => go(item)}>
          {item}<span>{item === 'Reports' && all.filter(row => row.status === 'New').length || ''}</span>
        </button>)}
      </nav>
      <div className="staff-local"><span className="staff-avatar">O</span><div>{staffOperator}</div>
        {onSignOut && <Button variant="default-ghost" size="small" onClick={onSignOut}>Sign out</Button>}
      </div>
    </aside>
    <main ref={contentPane} className="staff-main" tabIndex={0} aria-label="Dashboard content" aria-busy={loading}>
      {(staffSessionError || error) && <p className="staff-error" role="alert">{staffSessionError || error}</p>}
      {view === 'Reports' && (report ? <ReportDetail key={report.id} report={report} onBack={() => setReport(null)} openReport={open} openNode={openNode}
        onChange={async body => { setReport(await request('/' + report.id, body)); refresh(); }} />
        : <div className="staff-page">
          <header className="staff-heading"><h1>Reports</h1><Button variant="default-outline" onClick={() => go('Trends')}>Report trends</Button></header>
          <nav className="staff-tabs" aria-label="Report status">
            {[...statuses, 'All'].map(item => <button key={item} type="button" aria-pressed={status === item} onClick={() => { setStatus(item); setQuery(''); setPage(0); }}>{item}</button>)}
          </nav>
          <div className="staff-toolbar">
            <input type="search" aria-label="Search reports" placeholder="Search by reference or keyword" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />
            <details className="staff-filters"><summary>Filters</summary><div className="staff-filter-fields">
              <Select label="Category" value={category} onChange={value => { setCategory(value); setPage(0); }} choices={['All categories', ...categories]} />
              <Select label="Originating node" value={origin} onChange={value => { setOrigin(value); setPage(0); }} choices={['All nodes', ...new Set([...nodes.map(item => item.id), ...all.map(row => row.node ?? 'No node')])]} />
              <Select label="Owner" value={owner} onChange={value => { setOwner(value); setPage(0); }} choices={['Anyone', 'Unassigned', staffOperator]} />
              <Select label="Period" value={period} onChange={value => { setPeriod(value); setPage(0); }} choices={['All time', 'Last 7 days', 'Last 30 days']} />
              <Button variant="default-ghost" onClick={resetFilters}>Clear filters</Button>
            </div></details>
            <Button variant="default-outline" onClick={refresh}>Refresh</Button>
          </div>
          <div className="staff-table"><table>
            <thead><tr><th scope="col">Report</th><th scope="col">Issue location</th><th scope="col">Node</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col" aria-sort={ascending ? 'ascending' : 'descending'}><button onClick={() => { setAscending(!ascending); setPage(0); }}>Submitted {ascending ? '↑' : '↓'}</button></th></tr></thead>
            <tbody>{matches.slice(pageIndex * 15, (pageIndex + 1) * 15).map(row => <tr key={row.id}>
              <td><button className="staff-report-link" onClick={() => open(row.id)}>{row.description.length > 72 ? row.description.slice(0, 72) + '…' : row.description}</button><small>{row.category} · {row.id.slice(0, 8)}</small></td>
              <td>{row.location}</td><td>{row.node ?? '—'}</td><td>{row.owner ?? 'Unassigned'}</td><td><Status value={row.status} /></td><td>{date(row.submittedAt)}</td>
            </tr>)}</tbody>
          </table></div>
          {!matches.length && <div className="staff-empty"><strong>{reports ? 'No reports in this view' : error ? 'Reports unavailable' : 'Loading reports…'}</strong>
            {reports && !all.length && <a href={sitePath('?node=CRSNA-001')} target="_blank" rel="noreferrer">Open the reporting form</a>}</div>}
          {matches.length > 15 && <div className="staff-pagination">
            <Button variant="default-outline" disabled={!pageIndex} onClick={() => setPage(pageIndex - 1)}>Previous</Button><span>{pageIndex + 1} of {Math.ceil(matches.length / 15)}</span>
            <Button variant="default-outline" disabled={(pageIndex + 1) * 15 >= matches.length} onClick={() => setPage(pageIndex + 1)}>Next</Button>
          </div>}
        </div>)}
      {view === 'Trends' && <Trends rows={all.filter(withinPeriod)} period={period} setPeriod={setPeriod} onBack={() => go('Reports')} onDrill={viewReports} />}
      {view === 'Overview' && <Overview fleet={fleet} reports={reports} reportsError={error} openNode={openNode}
        openReport={open} openReports={openAllReports} />}
      {view === 'Fleet' && <Fleet fleet={fleet} key={node?.id ?? 'fleet'} node={node} openNode={openNode}
        reports={reports} reportsError={error} openReport={open} back={() => setNode(null)}
        viewReports={id => { setPeriod('All time'); viewReports(id); }} />}
    </main>
  </div>;
}

function RecentReports({ className, title, reports, error, empty, openReport, openReports }) {
  const heading = useId();
  return <section className={className} aria-labelledby={heading}>
    <header className="map-heading"><h2 id={heading}>{title}</h2>
      <Button variant="default-outline" onClick={openReports}>All reports</Button>
    </header>
    {reports?.length ? <ul className="overview-report-list">{reports.slice(0, 5).map(row =>
      <li key={row.id}>
        <button className="staff-report-link" onClick={() => openReport(row.id)}>{row.description}</button>
        <span>{row.location} · {date(row.submittedAt)}</span>
        <Status value={row.status} />
      </li>
    )}</ul> : <p className="staff-empty">{reports ? empty : error ? 'Reports unavailable' : 'Loading reports…'}</p>}
  </section>;
}

function Overview({ fleet, reports, reportsError, openNode, openReport, openReports }) {
  const mapDialog = useRef(null);
  const [expanded, setExpanded] = useState(false);
  return <div className="staff-page">
    <header className="staff-heading"><h1>Overview</h1></header>
    <div className="overview-columns">
      <FleetMap nodes={nodes} action={<Button variant="default-outline" onClick={() => {
        mapDialog.current.showModal();
        setExpanded(true);
      }}>Expand map</Button>} />
      <RecentReports className="overview-reports" title="Recent reports" reports={reports} error={reportsError}
        empty="No reports" openReport={openReport} openReports={openReports} />
    </div>
    <dialog className="map-dialog" ref={mapDialog} onClose={() => setExpanded(false)} aria-label="Expanded node map">
      {expanded && <FleetMap nodes={nodes} action={<Button variant="default-outline" onClick={() => mapDialog.current.close()}>Close map</Button>} />}
    </dialog>
    {hasNodeTelemetry && <FleetAlerts events={fleet.events} priorityOnly onNode={openNode} statusMessage={fleet.statusMessage} />}
  </div>;
}

function ReportDetail({ report, onBack, onChange, openNode, openReport }) {
  const [action, setAction] = useState('');
  const [text, setText] = useState('');
  const [category, setCategory] = useState(report.category);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const active = ['New', 'In progress'].includes(report.status);
  async function apply(next, value = text) {
    setBusy(true); setError('');
    try { await onChange({ action: next, text: value, category }); setAction(''); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  function choose(next) { setError(''); setText(next === 'edit' ? report.location : ''); setCategory(report.category); setAction(next); }
  const primary = { New: 'start', 'In progress': 'resolve', Resolved: 'reopen', Closed: 'reopen' }[report.status];

  return <div className="staff-page">
    <Button variant="default-ghost" onClick={onBack} disabled={busy}>Back to reports</Button>
    <header className="staff-heading"><h1>Report details</h1><Status value={report.status} /></header>
    <div className="staff-detail">
      <section className="staff-story">
        <p className="staff-description">{report.description}</p>
        {report.photo && <><Button variant="default-outline" onClick={() => setPhotoOpen(!photoOpen)}>{photoOpen ? 'Hide photo' : 'Open photo'}</Button>{photoOpen && <img className="staff-photo" src={report.photo} alt="Photo attached to report" />}</>}
        <section className="staff-activity"><h2>Activity</h2>
          <Button variant="default-outline" disabled={busy} onClick={() => choose('note')}>Add internal note</Button>
          <ul>{[...report.activity, { id: 'created', actor: 'Public reporting form', summary: 'Report submitted', createdAt: report.submittedAt }].map(item => <li key={item.id}>
            <strong>{item.actor}</strong><time dateTime={item.createdAt}>{date(item.createdAt)}</time><p>{item.summary}</p></li>)}</ul>
        </section>
      </section>
      <aside className="staff-properties">
        <dl>
          <dt>Reference</dt><dd className="staff-reference">{report.id}</dd>
          <dt>Category</dt><dd>{report.category}</dd>
          <dt>Issue location</dt><dd>{report.location}</dd>
          <dt>Originating node</dt><dd>{nodes.some(item => item.id === report.node) ? <button className="staff-link" onClick={() => openNode(report.node)}>{report.node}</button> : report.node ?? '—'}</dd>
          <dt>Owner</dt><dd>{report.owner ?? 'Unassigned'}</dd>
          {report.email && <><dt>Follow-up email</dt><dd><a className="staff-link" href={'mailto:' + encodeURIComponent(report.email)}>{report.email}</a></dd></>}
          {report.duplicateOf && <><dt>Duplicate of</dt><dd><button className="staff-link" onClick={() => openReport(report.duplicateOf)}>{report.duplicateOf}</button></dd></>}
        </dl>
        <Button variant="primary-fill" disabled={busy} onClick={() => primary === 'start' ? apply(primary, '') : choose(primary)}>{actionLabels[primary]}</Button>
        {report.owner !== staffOperator && <Button variant="default-outline" disabled={busy} onClick={() => apply('assign', '')}>Assign to me</Button>}
        <details className="staff-more"><summary>More actions</summary><div>
          <Button variant="default-ghost" onClick={async () => { try { await navigator.clipboard.writeText(report.id); setCopied(true); } catch { setError('Select the reference number to copy it.'); } }}>{copied ? 'Reference copied' : 'Copy reference'}</Button>
          <Button variant="default-ghost" disabled={busy} onClick={() => choose('edit')}>Edit details</Button>
          {active && <><Button variant="default-ghost" disabled={busy} onClick={() => choose('duplicate')}>Mark duplicate</Button><Button variant="danger-ghost" disabled={busy} onClick={() => choose('close')}>Close report</Button></>}
        </div></details>
      </aside>
    </div>
    {action && <form className="staff-action" onSubmit={event => { event.preventDefault(); apply(action); }}>
      <h2>{actionLabels[action]}</h2>
      {action === 'edit' && <Select label="Category" value={category} onChange={setCategory} choices={categories} />}
      <label className="dash-control">{prompts[action]}
        <textarea autoFocus required maxLength={action === 'edit' ? 200 : 2000} value={text} onChange={event => setText(event.target.value)} />
      </label>
      <div className="staff-actions"><Button type="submit" variant="primary-fill" disabled={busy}>{busy ? 'Saving…' : action === 'duplicate' ? 'Link and close' : 'Save'}</Button>
        <Button type="button" variant="default-outline" disabled={busy} onClick={() => setAction('')}>Cancel</Button></div>
    </form>}
    {error && <p className="staff-error" role="alert">{error}</p>}
  </div>;
}

function Trends({ rows, period, setPeriod, onBack, onDrill }) {
  const [category, setCategory] = useState('All categories');
  const filtered = rows.filter(row => category === 'All categories' || row.category === category);
  const groups = Map.groupBy(filtered, row => row.node ?? 'No node');
  const days = Map.groupBy(filtered, row => row.submittedAt.slice(0, 10));
  return <div className="staff-page">
    <Button variant="default-ghost" onClick={onBack}>Back to reports</Button>
    <header className="staff-heading"><h1>Report trends</h1></header>
    <div className="staff-toolbar">
      <Select label="Period" value={period} onChange={setPeriod} choices={['All time', 'Last 7 days', 'Last 30 days']} />
      <Select label="Category" value={category} onChange={setCategory} choices={['All categories', ...categories]} />
    </div>
    <section className="staff-chart"><h2>Reports over time</h2><p>{filtered.length} {filtered.length === 1 ? 'report' : 'reports'}</p>
      {[...days].reverse().map(([day, reports]) => <div className="staff-bar" key={day}><span>{day}</span><meter min="0" max={Math.max(1, ...Array.from(days.values(), group => group.length))} value={reports.length} aria-label={day} /><strong>{reports.length}</strong></div>)}
    </section>
    <section className="staff-chart"><h2>Category mix by originating node</h2>
      {[...groups].map(([id, group]) => <div className="staff-trend-row" key={id}>
        <div><strong>{id} · {group.length}</strong><p>{[...Map.groupBy(group, row => row.category)].map(([name, items]) => name + ' ' + items.length).join(' · ')}</p></div>
        <Button variant="default-outline" onClick={() => onDrill(id, category)}>View reports</Button>
      </div>)}
    </section>
  </div>;
}

const telemetryTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const eventLabels = {
  distress_like_sound: 'Distress-like sound',
  impact_sound: 'Impact sound',
  traffic_sound: 'Traffic sound',
  acoustic_incident: 'Acoustic incident',
};
const neverSeen = { status: 'Never seen', lastSeen: null, microphoneOn: null, events: [] };

function Fleet({ fleet, node, openNode, back, viewReports, reports, reportsError, openReport }) {
  const [filter, setFilter] = useState('All nodes');
  const [query, setQuery] = useState('');

  const dataFor = id => fleet.data?.[id] ?? (fleet.data ? neverSeen : { ...neverSeen, status: 'Unknown' });
  const message = hasNodeTelemetry && fleet.statusMessage && <p role="status">{fleet.statusMessage}</p>;
  if (!node) {
    const matches = nodes.filter(item => (filter === 'All nodes' || filter === dataFor(item.id).status)
      && [item.id, item.site].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
    return <div className="staff-page fleet-data">
      <header className="staff-heading"><h1>Fleet</h1></header>
      {message}
      {hasNodeTelemetry && fleet.data && <FleetAlerts events={fleet.events} onNode={openNode} />}
      <div className="staff-toolbar"><input type="search" aria-label="Search nodes" placeholder="Search by node or location" value={query} onChange={e => setQuery(e.target.value)} />
        {hasNodeTelemetry && <Select label="Health" value={filter} onChange={setFilter} choices={['All nodes', 'Online', 'Offline', 'Never seen']} />}</div>
      <div className="staff-table"><table><thead><tr><th>Node</th><th>Installation site</th>
        {hasNodeTelemetry && <><th>Health</th><th>Last seen</th></>}
        {hasNodeTelemetry && <th>Latest event</th>}</tr></thead>
        <tbody>{matches.map(item => {
          const { status, lastSeen, events } = dataFor(item.id);
          return <tr key={item.id}><td><button className="staff-link" onClick={() => openNode(item.id)}>{item.id}</button></td>
            <td>{item.site}</td>
            {hasNodeTelemetry && <><td><Status value={status} /></td><td>{lastSeen ? telemetryTime.format(new Date(lastSeen)) : '—'}</td></>}
            {hasNodeTelemetry && <td>{events[0]?.reason ?? eventLabels[events[0]?.event_type] ?? '—'}</td>}</tr>;
        })}</tbody>
      </table></div>{!matches.length && <p className="staff-empty">No matching nodes.</p>}
    </div>;
  }
  const { status, lastSeen, microphoneOn, events } = dataFor(node.id);
  return <div className="staff-page">
    <header className="staff-heading"><h1>{node.id}</h1>
      <Button variant="default-ghost" onClick={back}>Back to fleet</Button>
    </header>
    <p>{node.site}{hasNodeTelemetry && <> · <Status value={status} /></>}</p>
    {message}
    {!hasNodeTelemetry && <p className="staff-node-note">Live device alerts are unavailable here.</p>}
    {hasNodeTelemetry && fleet.data && <FleetAlerts events={events} nodeId={node.id} />}
    {hasNodeTelemetry && fleet.data && <section className="staff-chart"><h2>Node status</h2>
      <p>Last seen {lastSeen ? telemetryTime.format(new Date(lastSeen)) : '—'}</p>
      {microphoneOn != null && <p>{microphoneOn ? 'Microphone on' : 'Microphone off'}</p>}
    </section>}
    <RecentReports className="staff-chart" title="Reports for this node"
      reports={reports?.filter(row => row.node === node.id)} error={reportsError}
      empty="No reports for this node yet." openReport={openReport} openReports={() => viewReports(node.id)} />
  </div>;
}

const root = createRoot(document.getElementById('root'));
if (import.meta.env.MODE === 'self-hosted') {
  const StaffSignIn = lazy(() => import('./staff-signin.jsx'));
  root.render(<Suspense fallback={<p role="status">Loading dashboard…</p>}><StaffSignIn Dashboard={App} /></Suspense>);
} else {
  root.render(<App />);
}
