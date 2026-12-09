export const categories = ['Safety', 'Infrastructure', 'Accessibility', 'Quality of life', 'Other'];
const nodePattern = /^CRSNA-[A-Z0-9-]{1,32}$/;
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const photoPattern = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
export const maxBody = 900_000;

export function parseReport(input) {
  if (!input || typeof input !== 'object') return null;
  const { id, node, category, location, description, photo = null } = input;
  if (typeof id !== 'string' || !idPattern.test(id)
    || (node !== null && (typeof node !== 'string' || !nodePattern.test(node)))
    || !categories.includes(category)
    || typeof location !== 'string' || !location.trim() || location.length > 200
    || typeof description !== 'string' || !description.trim() || description.length > 2000
    || (photo !== null && (typeof photo !== 'string' || photo.length > 850_000 || !photoPattern.test(photo)))) return null;
  return { id, node, category, location: location.trim(), description: description.trim(), photo };
}

export function publicNode(value) {
  return typeof value === 'string' && nodePattern.test(value) ? value : null;
}

export const saveReport = `INSERT INTO reports
  (id, node, category, location, description, photo, submitted_at)
  VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`;

export function reportValues(report) {
  return [...Object.values(report), new Date().toISOString()];
}

export function parseReportEmail(input) {
  if (!input || typeof input !== 'object') return null;
  const { reference, email } = input;
  if (typeof reference !== 'string' || !idPattern.test(reference) || typeof email !== 'string') return null;
  const address = email.trim();
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(address)) return null;
  return { reference, email: address };
}

// Allow retries with the same address and keep the first address attached to the report.
export const saveReportEmail = `INSERT INTO report_contacts (report_id, email)
  SELECT id, ? FROM reports WHERE id = ?
  ON CONFLICT (report_id) DO UPDATE SET email = excluded.email
  WHERE report_contacts.email = excluded.email
  RETURNING report_id`;
