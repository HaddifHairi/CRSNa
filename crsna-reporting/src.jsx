import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, ButtonIcon } from '@govtechmy/myds-react/button';
import { CheckIcon, ChevronDownIcon, CopyIcon, UploadIcon } from '@govtechmy/myds-react/icon';
import { Input } from '@govtechmy/myds-react/input';
import { Label } from '@govtechmy/myds-react/label';
import { TextArea } from '@govtechmy/myds-react/textarea';
import '@govtechmy/myds-style/full.css';
import { categories } from './reports.mjs';
import { getNodeDetails } from './nodes.mjs';
import { onPages, requestApi, sitePath } from './app-endpoints.mjs';
import './ui.css';
import './style.css';

const { id: node, location: site } = getNodeDetails(new URLSearchParams(location.search).get('node'));
const initial = { category: '', location: site, description: '' };
const savedTitle = onPages ? 'Saved in this browser' : 'Report submitted';
const supportEmail = import.meta.env.MODE === 'self-hosted' ? import.meta.env.VITE_CRSNA_CONTACT_EMAIL : 'civrel@crsna.com';

if (node && site) {
  requestApi('/api/node-visits/' + node, { method: 'POST', keepalive: true }).catch(() => {});
}

async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    for (const limit of [1440, 960, 640]) {
      const scale = Math.min(1, limit / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.75);
      if (data.startsWith('data:image/jpeg;') && data.length <= 850_000) return data;
    }
    throw new Error('Photo too large');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ReportEmail({ reference, onSaving }) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState('idle');
  const busy = useRef(false);

  async function saveEmail(event) {
    event.preventDefault();
    if (busy.current || status === 'saved') return;
    busy.current = true;
    onSaving(true);
    setStatus('saving');
    try {
      const response = await fetch('/api/reports/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, email }),
      });
      if (!response.ok) throw new Error('Email could not be saved');
      setStatus('saved');
    } catch {
      setStatus('error');
    } finally {
      busy.current = false;
      onSaving(false);
    }
  }

  return <form className="report-email" onSubmit={saveEmail}>
    <div className="field">
      <Label size="medium" htmlFor="report-email">Email address (optional)</Label>
      <Input size="medium" className="report-input" id="report-email" type="email"
        autoComplete="email" autoCapitalize="none" maxLength={254}
        value={email} onChange={event => { setEmail(event.target.value); setStatus('idle'); }}
        disabled={status === 'saving' || status === 'saved'} required />
    </div>
    {status !== 'saved' && <Button type="submit" size="medium" variant="default-outline" className="email-button" disabled={status === 'saving'}>
      {status === 'saving' ? 'Saving…' : 'Save email'}
    </Button>}
    {status === 'error' && <p className="error" role="alert">Couldn’t save your email. Try again.</p>}
    <p className="email-status" role="status">{status === 'saved' ? 'Email saved.' : ''}</p>
  </form>;
}

function App() {
  const [fields, setFields] = useState(initial);
  const [photo, setPhoto] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const submission = useRef(null);
  const busy = useRef(false);
  const title = useRef(null);
  const photoInput = useRef(null);
  const referenceText = useRef(null);

  useEffect(() => {
    if (reference) title.current?.focus();
  }, [reference]);

  async function changePhoto(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      setPhoto(await preparePhoto(file));
      submission.current = null;
    } catch {
      setPhotoError('Choose a supported photo.');
    } finally {
      setPhotoBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy.current || photoBusy) return;
    if (!fields.location.trim() || !fields.description.trim()) {
      setSubmitError('Enter a location and description.');
      event.currentTarget.elements[fields.location.trim() ? 'description' : 'location'].focus();
      return;
    }
    busy.current = true;
    setSending(true);
    setSubmitError('');
    submission.current ??= globalThis.crypto?.randomUUID?.()
      ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, digit =>
        (Number(digit) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(digit) / 4)))).toString(16));
    try {
      const response = await requestApi('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, id: submission.current, node, photo }),
      });
      if (!response.ok) throw new Error('Submission failed');
      const body = await response.json();
      setReference(body.reference);
    } catch {
      setSubmitError('Couldn’t submit. Try again.');
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  function update(event) {
    const { name, value } = event.target;
    setFields(previous => ({ ...previous, [name]: value }));
    setSubmitError('');
    submission.current = null;
  }

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopyStatus('Reference number copied.');
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(referenceText.current);
      selection?.removeAllRanges();
      selection?.addRange(range);
      setCopyStatus('Use your device’s copy command to copy the selected number.');
    }
  }

  function restart() {
    setFields(initial);
    setPhoto(null);
    setPhotoError('');
    setReference('');
    setCopyStatus('');
    submission.current = null;
    requestAnimationFrame(() => title.current?.focus());
  }

  return <main className="report-page">
    <header className="brand"><img className="crsna-mark" src={sitePath('logo.svg')} width="32" height="32" alt="" /><span>CRSNa</span></header>
    <section className="report-card" aria-labelledby="report-title">
      <header className="hero">
        <div className="heading-row">
          {reference && <span className="success-icon"><CheckIcon aria-hidden="true" /></span>}
          <h1 id="report-title" tabIndex="-1" ref={title}>{reference ? savedTitle : 'Report an issue'}</h1>
        </div>
      </header>
      {node && <dl className="report-node">
        <div><dt>Node ID</dt><dd>{node}</dd></div>
        {site && <div><dt>Node location</dt><dd>{site}</dd></div>}
      </dl>}
      {onPages && !reference && <p className="confirmation-note">Use sample details. Reports stay in this browser.</p>}
      {reference ? <section className="confirmation">
        <dl className="reference"><dt>Reference number</dt><dd ref={referenceText}>{reference}</dd></dl>
        <Button type="button" size="medium" variant="default-outline" className="copy-button" onClick={copyReference}>
          <ButtonIcon><CopyIcon aria-hidden="true" /></ButtonIcon>
          Copy reference number
        </Button>
        <p className="copy-status" role="status">{copyStatus}</p>
        {!onPages && <>
          <p className="confirmation-note">Leave your email to receive updates on your report.
            {supportEmail && <> You can also contact <a href={'mailto:' + supportEmail}>{supportEmail}</a> with your reference number.</>}
          </p>
          <ReportEmail reference={reference} onSaving={setSavingEmail} />
        </>}
        <Button size="large" variant="primary-fill" className="primary" onClick={restart} disabled={savingEmail}>New report</Button>
      </section> : <form onSubmit={submit} className="report">
        <fieldset disabled={sending}>
          <div className="field">
            <Label size="medium" htmlFor="category">Category</Label>
            <div className="select">
              <select id="category" name="category" value={fields.category} onChange={update} required>
                <option value="" disabled>Select category</option>
                {categories.map(category => <option key={category}>{category}</option>)}
              </select>
              <ChevronDownIcon aria-hidden="true" width="20" height="20" />
            </div>
          </div>
          <div className="field">
            <Label size="medium" htmlFor="location">Issue location</Label>
            <Input size="medium" className="report-input" id="location" name="location" value={fields.location} onChange={update} maxLength={200} required />
          </div>
          <div className="field">
            <Label size="medium" htmlFor="description">What happened?</Label>
            <TextArea size="medium" className="report-description" id="description" name="description" value={fields.description} onChange={update} rows={3} maxLength={2000} required />
          </div>
          <div className="field">
            {photo && <img className="photo" src={photo} alt="Attached photo" />}
            <div className="photo-actions">
              <input hidden ref={photoInput} type="file" accept="image/*" onChange={changePhoto} />
              <Button type="button" className="photo-button" variant="default-outline" size="medium" disabled={photoBusy} onClick={() => photoInput.current?.click()}>
                <ButtonIcon><UploadIcon aria-hidden="true" /></ButtonIcon>
                {photoBusy ? 'Preparing photo…' : photo ? 'Replace photo' : 'Add photo'}
              </Button>
              {photo && <Button type="button" className="photo-button" variant="danger-ghost" size="medium" disabled={photoBusy} onClick={() => { setPhoto(null); setPhotoError(''); submission.current = null; }}>Remove photo</Button>}
            </div>
            {photoError && <p className="error" role="alert">{photoError}</p>}
          </div>
        </fieldset>
        {submitError && <p className="error" role="alert">{submitError}</p>}
        <Button size="large" variant="primary-fill" className="primary" type="submit" disabled={sending || photoBusy}>{
          onPages ? (sending ? 'Saving…' : 'Save report') : (sending ? 'Submitting…' : 'Submit report')
        }</Button>
      </form>}
    </section>
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
