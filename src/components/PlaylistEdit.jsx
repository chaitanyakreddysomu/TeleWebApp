import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { initData } from '../api.js';

export function SwitchField({ title, offLabel, onLabel, checked, onChange }) {
  return (
    <div className="edit-switch-field">
      <span className="edit-switch-title">{title}</span>
      <div className="edit-switch">
        <span className={checked ? '' : 'selected'}>{offLabel}</span>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={`${title}: ${checked ? onLabel : offLabel}`}
          className={`settings-toggle${checked ? ' on' : ''}`}
          onClick={() => onChange(!checked)}
        >
          <span className="settings-toggle-knob" />
        </button>
        <span className={checked ? 'selected' : ''}>{onLabel}</span>
      </div>
    </div>
  );
}

// Same leading-number/range extraction EpisodeList.jsx uses - duplicated
// rather than imported to avoid a circular import (EpisodeList imports
// SwitchField from this file).
const MAX_RANGE_SPAN = 20;

function episodeNumberRange(fileName) {
  const match = fileName?.match(/^(?:ep\.?\s*)?(\d+)\s*(?:-|to|&)\s*(\d+)(?!\s*%)\b/i);
  if (match) {
    const start = parseInt(match[1], 10);
    const end = parseInt(match[2], 10);
    if (end > start && end - start <= MAX_RANGE_SPAN) return [start, end];
  }
  const single = fileName?.match(/(\d+)/);
  return single ? [parseInt(single[1], 10), parseInt(single[1], 10)] : null;
}

function lastEpisodeNumber(episodes) {
  const numbers = (episodes || []).map((ep) => episodeNumberRange(ep.file_name)?.[1]).filter((n) => n != null);
  return numbers.length ? Math.max(...numbers) : null;
}

// "2026-01" (month input) <-> month_start/month_end ("2026-01-01"/"2026-02-01").
function monthInputValue(monthStart) {
  return monthStart ? monthStart.slice(0, 7) : '';
}
function monthStartFromInput(value) {
  return value ? `${value}-01` : '';
}
function monthEndFromInput(value) {
  if (!value) return '';
  const [y, m] = value.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return `${next}-01`;
}

export default function PlaylistEdit({ playlist, episodes, allPlaylists, onSaved, onBack }) {
  const [title, setTitle] = useState(playlist.title);
  const [status, setStatus] = useState(playlist.status || 'running');
  const [genre, setGenre] = useState(playlist.genre || '');
  const [description, setDescription] = useState(playlist.description || '');
  const [active, setActive] = useState(playlist.active !== false);
  const [kind, setKind] = useState(playlist.kind || 'normal');
  const isMembership = kind === 'membership';
  const [month, setMonth] = useState(monthInputValue(playlist.monthStart));
  const [sourceSeriesIds, setSourceSeriesIds] = useState(playlist.sourceSeriesIds || []);
  const sourceOptions = (allPlaylists || []).filter(
    (p) => p.id !== playlist.id && p.kind !== 'membership' && p.active !== false && (p.status || 'running') === 'running'
  );
  const [isPaid, setIsPaid] = useState(playlist.isPaid === true);
  const [perEpisodePricing, setPerEpisodePricing] = useState(playlist.perEpisodePricing === true);
  const [price, setPrice] = useState(String(playlist.priceCoins ?? 50));
  const [episodeCountMode, setEpisodeCountMode] = useState(
    playlist.episodeCountUseLast ? 'last' : playlist.episodeCountOverride == null ? 'auto' : 'manual'
  );
  const [episodeCountValue, setEpisodeCountValue] = useState(
    playlist.episodeCountOverride == null ? '' : String(playlist.episodeCountOverride)
  );
  const currentLastNumber = lastEpisodeNumber(episodes);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(playlist.imageUrl);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function handleFileChange(e) {
    const f = e.target.files[0];
    setFile(f || null);
    if (f) setPreview(URL.createObjectURL(f));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const form = new FormData();
      form.append('playlistId', playlist.id);
      form.append('title', title.trim());
      form.append('status', status);
      form.append('genre', genre.trim());
      form.append('description', description.trim());
      form.append('active', String(active));
      form.append('kind', kind);
      if (isMembership) {
        // Always fully paid, no per-episode mode - the backend forces this
        // too, but send it anyway so the form's own state stays consistent.
        form.append('isPaid', 'true');
        form.append('perEpisodePricing', 'false');
        form.append('priceCoins', price.trim());
        form.append('monthStart', monthStartFromInput(month));
        form.append('monthEnd', monthEndFromInput(month));
        form.append('sourceSeriesIds', JSON.stringify(sourceSeriesIds));
      } else {
        form.append('isPaid', String(isPaid));
        if (isPaid) {
          form.append('perEpisodePricing', String(perEpisodePricing));
          if (!perEpisodePricing) form.append('priceCoins', price.trim());
        }
        form.append('episodeCountMode', episodeCountMode);
        form.append('episodeCountOverride', episodeCountMode === 'manual' ? episodeCountValue.trim() : '');
      }
      if (file) form.append('image', file);

      const res = await fetch('/api/admin-update-playlist', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      await onSaved();
      onBack();
    } catch (err) {
      setError(`Save failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="admin">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Edit Series</h2>

      <form onSubmit={handleSubmit}>
        <label>
          Cover image
          <div className="edit-image-row">
            {preview ? (
              <img
                className="edit-image-preview"
                src={preview}
                alt=""
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
              />
            ) : (
              <div className="edit-image-preview edit-image-placeholder">📚</div>
            )}
            <input type="file" accept="image/*" onChange={handleFileChange} />
          </div>
        </label>

        <label>
          Title
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>

        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
          </select>
        </label>

        <label>
          Genre
          <input
            type="text"
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            placeholder="e.g. Horror, Comedy, Drama"
          />
        </label>

        <label>
          Description
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Shown on the series page, e.g. a synopsis"
            rows={4}
          />
        </label>

        <label>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="normal">Normal series</option>
            <option value="membership">Membership (monthly bundle)</option>
          </select>
        </label>

        {isMembership ? (
          <>
            <div className="status">
              Pulls in every episode uploaded that month to the series picked below - nothing is moved, it's
              computed live. Always fully paid, no free preview.
            </div>

            <label>
              Month
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} required />
            </label>

            <label>
              Price (coins to unlock this month)
              <input type="number" min="1" step="1" value={price} onChange={(e) => setPrice(e.target.value)} required />
            </label>

            <div className="edit-switch-field edit-source-field">
              <div className="edit-source-header">
                <span className="edit-switch-title">Source series</span>
                <button
                  type="button"
                  className="edit-source-selectall"
                  onClick={() =>
                    setSourceSeriesIds((ids) =>
                      ids.length === sourceOptions.length ? [] : sourceOptions.map((p) => p.id)
                    )
                  }
                >
                  {sourceSeriesIds.length === sourceOptions.length ? 'Clear all' : 'Select all'}
                </button>
              </div>
              {sourceOptions.map((p) => (
                <label key={p.id} className="edit-checkbox-field">
                  <input
                    type="checkbox"
                    checked={sourceSeriesIds.includes(p.id)}
                    onChange={(e) =>
                      setSourceSeriesIds((ids) =>
                        e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id)
                      )
                    }
                  />
                  {p.title}
                </label>
              ))}
            </div>

            <div className="edit-switch-row">
              <SwitchField title="Visibility" offLabel="Inactive" onLabel="Active" checked={active} onChange={setActive} />
            </div>
          </>
        ) : (
          <>
            <div className="edit-switch-row">
              <SwitchField title="Type" offLabel="Free" onLabel="Paid" checked={isPaid} onChange={setIsPaid} />
              <div className="edit-switch-divider" />
              <SwitchField title="Visibility" offLabel="Inactive" onLabel="Active" checked={active} onChange={setActive} />
            </div>

            {isPaid && (
              <label className="edit-checkbox-field">
                <input
                  type="checkbox"
                  checked={perEpisodePricing}
                  onChange={(e) => setPerEpisodePricing(e.target.checked)}
                />
                Charge per episode (first 10 free, then 1 coin each - no whole-series price)
              </label>
            )}

            {isPaid && !perEpisodePricing && (
              <label>
                Price (coins to unlock the full series)
                <input type="number" min="1" step="1" value={price} onChange={(e) => setPrice(e.target.value)} required />
              </label>
            )}

            <label>
              Episode count
              <select value={episodeCountMode} onChange={(e) => setEpisodeCountMode(e.target.value)}>
                <option value="auto">Auto (count of uploaded episodes)</option>
                <option value="manual">Manual</option>
                <option value="last">Last episode number</option>
              </select>
            </label>

            {episodeCountMode === 'manual' && (
              <label>
                Episode count value
                <input
                  type="number"
                  min="0"
                  value={episodeCountValue}
                  onChange={(e) => setEpisodeCountValue(e.target.value)}
                  placeholder="e.g. 150"
                />
              </label>
            )}

            {episodeCountMode === 'last' && (
              <div className="status">
                Shown count will always track the highest episode number uploaded
                {currentLastNumber != null ? ` (currently ${currentLastNumber})` : ''} - updates automatically as new
                episodes are added, no need to edit this again.
              </div>
            )}
          </>
        )}

        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </form>
      {error && <div className="status">{error}</div>}
    </section>
  );
}
