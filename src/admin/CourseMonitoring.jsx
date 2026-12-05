import React, { useState } from 'react';
import { useAdmin } from './AdminContext';
import { allClasses } from '../cms/model';
import { saveCourseClassification, describeError } from '../cms/store';
import { Notice } from './ui';

const CHOICES = [
  { value: '', label: 'Not classified (treated as free)' },
  { value: 'free', label: 'Free' },
  { value: 'paid', label: 'Paid' },
];

const stateOf = (doc) => (doc && doc.free === false ? 'paid' : doc && doc.free === true ? 'free' : '');

function Row({ course, doc, user, onSaved }) {
  const [kind, setKind] = useState(stateOf(doc));
  const [monitoring, setMonitoring] = useState(doc && doc.monitoring === 'on' ? 'on' : 'off');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const saved = stateOf(doc);
  const dirty = kind !== saved || (kind === 'paid' && monitoring !== (doc && doc.monitoring === 'on' ? 'on' : 'off'));
  // A course must be classified before it can be saved; "Not classified" is only the starting state.
  const canSave = !busy && dirty && (kind === 'free' || kind === 'paid');

  const changeKind = (v) => {
    setKind(v);
    if (v !== 'paid') setMonitoring('off'); // monitoring can never stay on for a free or unclassified course
  };
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await saveCourseClassification({ ...course, order: doc ? doc.order : 0 }, { free: kind === 'paid' ? false : true, monitoring }, user);
      setMsg({ kind: 'ok', text: 'Saved.' });
      onSaved();
    } catch (e) {
      setMsg({ kind: 'error', text: describeError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr>
      <th scope="row">{course.title}</th>
      <td>
        <label className="ap-muted" htmlFor={`free-${course.id}`}>Free or paid</label>
        <select id={`free-${course.id}`} className="ap-input" value={kind} onChange={(e) => changeKind(e.target.value)}>
          {CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </td>
      <td>
        <label className="ap-muted" htmlFor={`mon-${course.id}`}>Monitoring</label>
        <select id={`mon-${course.id}`} className="ap-input" value={kind === 'paid' ? monitoring : 'off'} disabled={kind !== 'paid'} onChange={(e) => setMonitoring(e.target.value)}>
          <option value="off">Off</option>
          <option value="on">On</option>
        </select>
        {kind !== 'paid' && <small className="ap-muted">Only a paid course can be monitored.</small>}
      </td>
      <td>
        <button type="button" className="ap-btn ap-btn--primary ap-btn--sm" disabled={!canSave} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        {msg && <small role={msg.kind === 'error' ? 'alert' : 'status'} className={msg.kind === 'error' ? 'adm-err' : 'ap-muted'}> {msg.text}</small>}
      </td>
    </tr>
  );
}

/** Free / Paid classification and the course-level monitoring switch, including Class 9, Class 10 and NEET. */
export default function CourseMonitoring() {
  const { user, content } = useAdmin();
  const { data, reload } = content;
  const courses = allClasses(data);
  const unclassified = courses.filter((c) => stateOf((data.courses || []).find((d) => d.id === c.id)) === '').length;
  return (
    <div className="ap-stack" style={{ gap: 18 }}>
      <header className="ap-pagehead"><div><h1>Free / paid and monitoring</h1><p>Decide which courses are free and which paid, and whether a paid course may use monitoring.</p></div></header>
      <Notice kind="info">Free courses play like ordinary YouTube lectures: no camera, no face check, no attention monitoring. A course that has not been classified is treated as free, so nothing is monitored until you classify it as Paid and switch monitoring on. Batches and lectures can refine a paid course in their own forms, but they can never turn monitoring on for a free one.</Notice>
      {unclassified > 0 && <Notice kind="info">{unclassified} course(s) are not classified yet. They behave as free courses.</Notice>}
      <div className="ap-card ap-panel" style={{ overflowX: 'auto' }}>
        <table className="adm-table">
          <thead><tr><th scope="col">Course</th><th scope="col">Free or paid</th><th scope="col">Monitoring</th><th scope="col"><span className="ap-sr-only">Save</span></th></tr></thead>
          <tbody>
            {courses.map((c) => <Row key={`${c.id}:${stateOf((data.courses || []).find((d) => d.id === c.id))}`} course={c} doc={(data.courses || []).find((d) => d.id === c.id)} user={user} onSaved={reload} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
