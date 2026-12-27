import React, { useState } from 'react';

export default function LocalProfileEditor({ profile, save }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(profile.name || '');
  const [photo, setPhoto] = useState(profile.photo || '');
  const [message, setMessage] = useState('');
  function choose(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 512000) {
      setMessage('Choose a JPG, PNG or WebP up to 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { setPhoto(String(reader.result)); setMessage('Photo selected. Save to keep it in this browser.'); };
    reader.onerror = () => setMessage('Could not read the selected image.');
    reader.readAsDataURL(file);
  }
  return <section className="ap-card ap-panel" aria-label="Edit local student profile">
    <button type="button" className="ap-btn ap-btn--ghost" onClick={() => { setName(profile.name || ''); setPhoto(profile.photo || ''); setOpen(!open); setMessage(''); }}>{open ? 'Close editor' : 'Edit profile'}</button>
    {open && <form className="ap-stack" onSubmit={async e => { e.preventDefault(); try { await save({name: name.trim(), photo}); setOpen(false); setMessage('Local profile saved.'); } catch (err) { setMessage('Unable to save profile in this browser.'); } }}>
      <label>Display name<input required maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Choose profile photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={choose} /></label>
      {photo && <><img src={photo} alt="Selected profile" style={{width: 64,height: 64,objectFit: 'cover',borderRadius: '50%'}} /><button type="button" className="ap-btn ap-btn--ghost" onClick={() => setPhoto('')}>Remove photo</button></>}
      <button type="submit" className="ap-btn ap-btn--primary">Save profile</button>
    </form>}
    {message && <p role="status">{message}</p>}
    <p className="ap-muted">Local preview: name and optional photo stay in this browser. No account or camera data is uploaded.</p>
  </section>;
}