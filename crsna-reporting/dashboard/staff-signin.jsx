import React, { useEffect, useState } from 'react';
import { Button } from '@govtechmy/myds-react/button';

const sessionPath = '/api/staff/session';

async function configureFirebase(config) {
  const [app, staff] = await Promise.all([import('@firebase/app'), import('@firebase/auth')]);
  const { getAuth, GoogleAuthProvider, onIdTokenChanged, signInWithPopup, signOut } = staff;
  return { auth: getAuth(app.initializeApp(config)), GoogleAuthProvider, onIdTokenChanged, signInWithPopup, signOut };
}

export default function StaffSignIn({ Dashboard }) {
  const [settings, setSettings] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    fetch(sessionPath, { signal: request.signal }).then(response => {
      if (!response.ok) throw new Error('Staff session unavailable');
      return response.json();
    }).then(async config => {
      const firebase = config.firebase ? await configureFirebase(config.firebase) : null;
      if (!request.signal.aborted) setSettings({ firebase });
    }).catch(() => {
      if (!request.signal.aborted) setFailed(true);
    });
    return () => request.abort();
  }, []);

  if (failed) return <main className="staff-page"><p role="alert">Couldn’t open the staff dashboard.</p></main>;
  if (!settings) return <main className="staff-page"><p role="status">Loading dashboard…</p></main>;
  return settings.firebase ? <GoogleStaff firebase={settings.firebase} Dashboard={Dashboard} /> : <Dashboard />;
}

function GoogleStaff({ firebase, Dashboard }) {
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let request;
    let timer;
    let active = true;
    const unsubscribe = firebase.onIdTokenChanged(firebase.auth, user => {
      request?.abort();
      clearInterval(timer);
      if (!user) {
        setSignedIn(false);
        return;
      }
      async function refreshSession() {
        request?.abort();
        const controller = new AbortController();
        request = controller;
        try {
          const token = await user.getIdToken();
          const response = await fetch(sessionPath, {
            method: 'POST', signal: controller.signal, headers: { Authorization: 'Bearer ' + token },
          });
          if (!active || controller.signal.aborted) return;
          setSignedIn(response.ok);
          setError(response.ok ? '' : 'This account doesn’t have staff access.');
        } catch {
          if (!active || controller.signal.aborted) return;
          setSignedIn(false);
          setError('Couldn’t sign in. Try again.');
        }
      }
      refreshSession();
      timer = setInterval(refreshSession, 10 * 60 * 1000);
    });
    return () => {
      active = false;
      request?.abort();
      clearInterval(timer);
      unsubscribe();
    };
  }, [firebase]);

  async function signIn() {
    setBusy(true);
    setError('');
    try {
      const provider = new firebase.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await firebase.signInWithPopup(firebase.auth, provider);
    } catch {
      setError('Couldn’t sign in. Allow the sign-in window and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      const response = await fetch(sessionPath, { method: 'DELETE' });
      if (!response.ok) throw new Error('Could not end session');
      await firebase.signOut(firebase.auth);
    } catch {
      setError('Couldn’t finish signing out. Try again.');
    }
  }

  if (signedIn) return <Dashboard onSignOut={signOut} staffSessionError={error} />;
  return <main className="staff-page staff-signin">
    <header className="staff-heading"><h1>CRSNa staff dashboard</h1></header>
    <Button variant="primary-fill" disabled={busy} onClick={signIn}>Sign in with Google</Button>
    {error && <p className="staff-signin-error" role="alert">{error}</p>}
  </main>;
}
