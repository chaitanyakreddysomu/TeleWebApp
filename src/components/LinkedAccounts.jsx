import { useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { api, isInTelegram } from '../api.js';

export default function LinkedAccounts({ me, onBack, onChange }) {
  const [googleLinked, setGoogleLinked] = useState(me?.googleLinked || null);
  const [phoneLinked, setPhoneLinked] = useState(me?.phoneLinked || null);
  const [googleLinkError, setGoogleLinkError] = useState('');
  const [openingGoogleLink, setOpeningGoogleLink] = useState(false);
  const [sharingContact, setSharingContact] = useState(false);

  // Google refuses to sign in inside Telegram's embedded WebView (shows a
  // blank page after picking an account) - so instead of signing in here, we
  // mint a short-lived token and hand off to the device's real browser via
  // openLink, where a plain static page (public/link-google.html) finishes
  // the actual Google sign-in and calls the backend itself.
  async function handleLinkGoogleClick() {
    setGoogleLinkError('');
    setOpeningGoogleLink(true);
    try {
      const { url } = await api('/api/google-link-start');
      const tg = window.Telegram?.WebApp;
      if (tg?.openLink) tg.openLink(url);
      else window.open(url, '_blank');

      let tries = 0;
      const poll = setInterval(async () => {
        tries += 1;
        try {
          const data = await api('/api/whoami');
          if (data.googleLinked) {
            setGoogleLinked(data.googleLinked);
            onChange?.({ googleLinked: data.googleLinked, phoneLinked });
            clearInterval(poll);
            setOpeningGoogleLink(false);
          } else if (tries >= 30) {
            clearInterval(poll);
            setOpeningGoogleLink(false);
          }
        } catch {
          clearInterval(poll);
          setOpeningGoogleLink(false);
        }
      }, 2000);
    } catch (err) {
      setGoogleLinkError(err.message);
      setOpeningGoogleLink(false);
    }
  }

  function handleSharePhone() {
    if (!window.Telegram?.WebApp?.requestContact) return;
    setSharingContact(true);
    window.Telegram.WebApp.requestContact((sent) => {
      if (!sent) {
        setSharingContact(false);
        return;
      }
      // Telegram delivers the actual number to the bot as a chat message, not
      // back to this callback - poll whoami for a bit until the webhook has
      // had a chance to save it.
      let tries = 0;
      const poll = setInterval(async () => {
        tries += 1;
        try {
          const data = await api('/api/whoami');
          if (data.phoneLinked) {
            setPhoneLinked(data.phoneLinked);
            onChange?.({ googleLinked, phoneLinked: data.phoneLinked });
            clearInterval(poll);
            setSharingContact(false);
          } else if (tries >= 8) {
            clearInterval(poll);
            setSharingContact(false);
          }
        } catch {
          clearInterval(poll);
          setSharingContact(false);
        }
      }, 2000);
    });
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>

      <h2 className="profile-section-title" style={{ marginTop: 8 }}>Linked accounts</h2>

      <div className="linked-row">
        <div className="linked-row-label">Phone number</div>
        {phoneLinked ? (
          <div className="linked-row-value">{phoneLinked}</div>
        ) : isInTelegram() ? (
          <button type="button" className="link-now-btn" onClick={handleSharePhone} disabled={sharingContact}>
            <Plus size={14} /> {sharingContact ? 'Waiting…' : 'Link now'}
          </button>
        ) : (
          <div className="linked-row-value muted">Open in Telegram</div>
        )}
      </div>

      <div className="linked-row">
        <div className="linked-row-label">Google account</div>
        {googleLinked ? (
          <div className="linked-row-value">{googleLinked.email}</div>
        ) : (
          <button type="button" className="link-now-btn" onClick={handleLinkGoogleClick} disabled={openingGoogleLink}>
            <Plus size={14} /> {openingGoogleLink ? 'Waiting…' : 'Link now'}
          </button>
        )}
      </div>
      {googleLinkError && <div className="status">{googleLinkError}</div>}
    </section>
  );
}
