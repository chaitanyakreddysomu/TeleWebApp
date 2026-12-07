import { useState } from 'react';
import { initData } from '../api.js';

export default function AdminUpload({ onUploaded, onBack }) {
  const [title, setTitle] = useState('');
  const [file, setFile] = useState(null);
  const [status, setStatus] = useState('');
  const [refreshStatus, setRefreshStatus] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setStatus('Uploading...');
    const form = new FormData();
    form.append('title', title.trim());
    form.append('audio', file);
    try {
      const res = await fetch('/api/admin-upload', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      setStatus('Uploaded!');
      setTitle('');
      setFile(null);
      e.target.reset();
      await onUploaded();
    } catch (err) {
      setStatus(`Failed: ${err.message}`);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshStatus('Checking episodes against Telegram...');
    try {
      const res = await fetch('/api/admin-refresh-episodes', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (!res.ok) throw new Error(await res.text());
      const { checked, removed, imagesCleared } = await res.json();
      setRefreshStatus(
        `Checked ${checked}, removed ${removed} no longer on Telegram` +
          (imagesCleared ? `, cleared ${imagesCleared} broken playlist image${imagesCleared === 1 ? '' : 's'}.` : '.')
      );
      await onUploaded();
    } catch (err) {
      setRefreshStatus(`Failed: ${err.message}`);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="admin">
      <button type="button" className="back-btn" onClick={onBack}>&larr; Back</button>
      <h2>Admin: Upload Episode</h2>
      <form onSubmit={handleSubmit}>
        <label>
          Title (sent as the Telegram caption)
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label>
          Audio file
          <input type="file" accept="audio/*" onChange={(e) => setFile(e.target.files[0])} required />
        </label>
        <button type="submit">Upload</button>
      </form>
      <p className="muted">
        Short clips only (~6MB). For longer episodes, post the audio directly into the private
        channel — it's indexed automatically.
      </p>
      <div className="status">{status}</div>

      <hr className="divider" />
      <button type="button" className="secondary" onClick={handleRefresh} disabled={refreshing}>
        {refreshing ? 'Refreshing…' : 'Refresh episodes'}
      </button>
      <p className="muted">
        Checks every episode against Telegram and removes any whose audio was deleted from the
        channel (Telegram doesn't notify the app automatically when you delete a channel post).
      </p>
      <div className="status">{refreshStatus}</div>
    </section>
  );
}
