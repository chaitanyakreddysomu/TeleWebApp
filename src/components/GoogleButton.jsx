import { useEffect, useRef, useState } from 'react';
import { GOOGLE_CLIENT_ID, loadGoogleScript } from '../api.js';

// Renders Google Identity Services' own sign-in button into a div (rather
// than building a custom button + google.accounts.id.prompt(), which Google
// can silently skip e.g. if One Tap was dismissed recently) and hands the
// resulting ID token credential up to the caller to verify server-side.
export default function GoogleButton({ onCredential, text = 'continue_with' }) {
  const divRef = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    loadGoogleScript()
      .then((google) => {
        if (cancelled || !divRef.current) return;
        google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (resp) => onCredential(resp.credential),
        });
        google.accounts.id.renderButton(divRef.current, { theme: 'outline', size: 'large', text, width: 280 });
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [onCredential, text]);

  return (
    <div>
      <div ref={divRef} />
      {error && <div className="status">{error}</div>}
    </div>
  );
}
