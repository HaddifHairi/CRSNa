import { categories } from './reports.mjs';

export const staffOperator = 'Operator';
const formerOperator = 'Demo operator';
export const reportStatuses = ['New', 'In progress', 'Resolved', 'Closed'];
const statuses = { start: 'In progress', resolve: 'Resolved', close: 'Closed', reopen: 'In progress', duplicate: 'Closed' };
const sourceStatuses = { start: ['New'], resolve: ['In progress'], close: ['New', 'In progress'], reopen: ['Resolved', 'Closed'], duplicate: ['New', 'In progress'] };

const selected = `r.id, r.node, r.description, r.submitted_at AS submittedAt,
    COALESCE(w.category,r.category) AS category, COALESCE(w.location,r.location) AS location,
    COALESCE(w.status,'New') AS status,
    CASE WHEN w.owner='${formerOperator}' THEN '${staffOperator}' ELSE w.owner END AS owner, w.duplicate_of AS duplicateOf`;
const from = 'FROM reports r LEFT JOIN report_workflow w ON w.report_id=r.id';

export const reportList = `SELECT ${selected} ${from} ORDER BY r.submitted_at DESC, r.id`;
export const reportDetail = `SELECT ${selected}, r.photo, c.email ${from}
  LEFT JOIN report_contacts c ON c.report_id=r.id WHERE r.id=?`;
export const reportActivity = `SELECT id,
  CASE WHEN actor='${formerOperator}' THEN '${staffOperator}' ELSE actor END AS actor,
  CASE WHEN summary='Assigned to ${formerOperator}' THEN 'Assigned to ${staffOperator}' ELSE summary END AS summary,
  created_at AS createdAt FROM report_activity WHERE report_id=? ORDER BY id DESC`;
export const workflowColumns = 'report_workflow(report_id,status,owner,category,location,duplicate_of)';
export const applyWorkflow = `ON CONFLICT(report_id) DO UPDATE SET status=excluded.status, owner=excluded.owner,
  category=excluded.category, location=excluded.location, duplicate_of=excluded.duplicate_of`;

export function change(report, body, target) {
  const { action } = body ?? {};
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (text.length > 2000) return null;
  if (action === 'note') return text || null;
  if (action === 'assign') {
    if (report.owner === staffOperator) return null;
    report.owner = staffOperator;
    return 'Assigned to ' + staffOperator;
  }
  if (action === 'edit') {
    if (!categories.includes(body.category) || !text || text.length > 200) return null;
    const summary = `Details updated · ${report.category} → ${body.category}; ${report.location} → ${text}`;
    report.category = body.category;
    report.location = text;
    return summary;
  }
  if (!Object.hasOwn(sourceStatuses, action) || !sourceStatuses[action].includes(report.status)) return null;
  if (['resolve', 'close', 'reopen'].includes(action) && !text) return null;
  if (action === 'duplicate') {
    if (!target || target.id === report.id || target.duplicateOf) return null;
    report.duplicateOf = target.id;
  }
  if (action === 'reopen') report.duplicateOf = null;
  const previous = report.status;
  report.status = statuses[action];
  if (action === 'start') report.owner ??= staffOperator;
  return `${previous} → ${report.status}${text ? ' · ' + text : ''}`;
}
