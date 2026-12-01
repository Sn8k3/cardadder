const BUCKET = 'card-images';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const ext = f => (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
const friendly = err => /failed to fetch|networkerror|load failed/i.test(err.message || String(err))
  ? "Can't reach Supabase. Check SUPABASE_URL in config.js, that your project isn't paused, and that an ad blocker isn't blocking it."
  : (err.message || String(err));
function say(text, bad) { const m = $('#msg'); m.textContent = text; m.className = bad ? 'bad' : 'ok'; }

let editing = null;          // { id, front, back, parallels } while editing a card
const expanded = new Set();  // card ids whose parallels are showing

// ---------- Photo fields, with a "No photo available" toggle ----------
function noPhotoToggle(input, required) {
  input.dataset.req = required ? '1' : '';
  input.required = required;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'ghost nophoto'; btn.textContent = 'No photo available';
  btn.setAttribute('aria-pressed', 'false');
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on));
    input.disabled = on;
    if (on) input.value = '';
    input.required = !on && input.dataset.req === '1';
  });
  input.after(btn);
  input._btn = btn;
}
function setCurrent(input, url) {
  const label = input.closest('label');
  const old = label.querySelector('.cur'); if (old) old.remove();
  if (!url) return;
  const d = document.createElement('div'); d.className = 'cur';
  d.innerHTML = `<img src="${esc(url)}" alt=""><span>Current photo. Kept unless you choose a new one.</span>`;
  label.append(d);
}
function resetPhoto(input, required) {
  input.value = ''; input.disabled = false; input.dataset.req = required ? '1' : ''; input.required = required;
  input._btn.setAttribute('aria-pressed', 'false'); setCurrent(input, null);
}
const photoChoice = input => input.disabled ? { kind: 'none' }
  : (input.files && input.files[0]) ? { kind: 'file', file: input.files[0] } : { kind: 'keep' };

// Wired first so the buttons work even if the Supabase setup below fails.
noPhotoToggle($('#front'), true);
noPhotoToggle($('#back'), true);

function addParallelRow(p) {
  const row = document.createElement('div');
  row.className = 'prow'; row._p = p || null;
  row.innerHTML = `<label>Parallel<input class="pname" required placeholder="Silver Prizm"></label>
    <label>Front photo<input class="pfile" type="file" accept="image/*"></label>
    <label>Autographed
      <select class="pauto"><option value="no">No</option><option value="yes">Yes</option></select></label>
    <label>Serial numbered
      <select class="pserial"><option value="none">None</option><option value="num">Numbered to</option></select></label>
    <label class="pnumwrap">Numbered to (print run)
      <input class="pnum" type="number" min="1" step="1" placeholder="e.g. 99" disabled></label>
    <button type="button" class="ghost premove">Remove</button>`;
  const file = row.querySelector('.pfile'), serial = row.querySelector('.pserial'), num = row.querySelector('.pnum');
  noPhotoToggle(file, !p);
  serial.addEventListener('change', () => {
    const on = serial.value === 'num';
    num.disabled = !on; num.required = on; if (!on) num.value = '';
  });
  row.querySelector('.premove').addEventListener('click', () => row.remove());
  if (p) {
    row.querySelector('.pname').value = p.name;
    row.querySelector('.pauto').value = p.autographed ? 'yes' : 'no';
    if (p.serial_numbered_to) { serial.value = 'num'; num.disabled = false; num.required = true; num.value = p.serial_numbered_to; }
    setCurrent(file, p.front_image_url);
  }
  $('#parallels').append(row);
}
$('#addParallel').addEventListener('click', () => addParallelRow());

function resetForm() {
  $('#cardForm').reset(); $('#parallels').innerHTML = '';
  resetPhoto($('#front'), true); resetPhoto($('#back'), true);
  editing = null;
  $('#formTitle').textContent = 'Add a card';
  $('#saveBtn').textContent = 'Add card';
  $('#cancelEdit').hidden = true;
}
$('#cancelEdit').addEventListener('click', () => { resetForm(); say(''); });

// ---------- Supabase setup ----------
let sb = null, setupError = '';
try {
  if (typeof supabase === 'undefined') throw new Error('The Supabase library did not load. Check your internet connection or ad blocker.');
  const cfg = window.CONFIG;
  if (!cfg) throw new Error('config.js did not load or has a typo (check the quotes and commas). Make sure it is in the same folder as index.html.');
  if (!cfg.SUPABASE_URL || /YOUR_/.test(cfg.SUPABASE_URL))
    throw new Error('SUPABASE_URL in config.js is still the placeholder. Paste your Project URL (like https://abcdxyz.supabase.co).');
  if (!/^https:\/\/[^\s/]+\.supabase\.co\/?$/.test(cfg.SUPABASE_URL.trim()))
    throw new Error('SUPABASE_URL should look like https://abcdxyz.supabase.co with nothing after .co. Yours is: ' + cfg.SUPABASE_URL);
  if (!cfg.SUPABASE_ANON_KEY || /YOUR_/.test(cfg.SUPABASE_ANON_KEY))
    throw new Error('SUPABASE_ANON_KEY in config.js is still the placeholder. Paste your publishable (or anon) key.');
  sb = supabase.createClient(cfg.SUPABASE_URL.trim(), cfg.SUPABASE_ANON_KEY.trim());
} catch (err) { setupError = err.message; say(setupError, true); }

// ---------- Storage helpers ----------
async function upload(path, file) {
  const { error } = await sb.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw error;
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
function pathFromUrl(url) {
  const i = url ? url.indexOf(`/${BUCKET}/`) : -1;
  return i < 0 ? null : decodeURIComponent(url.slice(i + BUCKET.length + 2));
}
async function removeFiles(urls) {
  const paths = urls.map(pathFromUrl).filter(Boolean);
  if (!paths.length) return;
  try { await sb.storage.from(BUCKET).remove(paths); } catch (e) { /* leftover files are harmless */ }
}
// Works out the photo URL to store: a new upload, nothing, or the existing one.
async function resolvePhoto(input, base, existingUrl, garbage) {
  const c = photoChoice(input);
  if (c.kind === 'file') {
    const url = await upload(`${base}-${Date.now()}.${ext(c.file)}`, c.file);
    if (existingUrl) garbage.push(existingUrl);
    return url;
  }
  if (c.kind === 'none') { if (existingUrl) garbage.push(existingUrl); return null; }
  return existingUrl || null;
}
async function removeCard(id) {
  const { data: files } = await sb.storage.from(BUCKET).list(String(id));
  if (files && files.length) await sb.storage.from(BUCKET).remove(files.map(f => `${id}/${f.name}`));
  return sb.from('cards').delete().eq('id', id);   // parallels are deleted with it
}

// ---------- Card list with expandable parallels ----------
const serialText = n => n ? `Numbered to ${n}` : 'Not numbered';
function detailHtml(c) {
  const pc = c.parallels || [];
  return (c.notes ? `<p><strong>Notes:</strong> ${esc(c.notes)}</p>` : '') +
    (pc.length ? `<div class="pcards">${pc.map(p => `<div class="pc">
        ${p.front_image_url ? `<img src="${esc(p.front_image_url)}" alt="${esc(p.name)} front">` : '<div class="nophotobox">No photo available</div>'}
        <strong>${esc(p.name)}</strong><span>Autographed: ${p.autographed ? 'Yes' : 'No'}</span>
        <span>${serialText(p.serial_numbered_to)}</span></div>`).join('')}</div>`
      : '<p class="hint">No parallels on this card.</p>');
}

async function refresh() {
  if (!sb) return;
  const { data, error } = await sb.from('cards')
    .select('id, player, year, card_number, set_name, subset, manufacturer, notes, front_image_url, parallels(id, name, front_image_url, autographed, serial_numbered_to)')
    .order('id', { ascending: false });
  if (error) return say(friendly(error), true);
  $('#cardsTable').innerHTML = '<tr><th></th><th>Name</th><th>Year</th><th>#</th><th>Set / subset</th><th>Manufacturer</th><th></th><th></th></tr>' +
    (data.length ? data.map(c => {
      const open = expanded.has(c.id), n = (c.parallels || []).length;
      return `<tr>
        <td>${c.front_image_url ? `<img src="${esc(c.front_image_url)}" alt="">` : ''}</td>
        <td>${esc(c.player)}</td><td>${c.year}</td><td>${esc(c.card_number)}</td>
        <td>${esc(c.set_name)}${c.subset ? ' / ' + esc(c.subset) : ''}</td><td>${esc(c.manufacturer)}</td>
        <td><button class="ghost small" data-toggle="${c.id}" data-count="${n}" aria-expanded="${open}">${open ? 'Hide' : 'Show'} parallels (${n})</button></td>
        <td class="acts"><button class="ghost small" data-edit="${c.id}">Edit</button> <button class="del" data-del="${c.id}">Delete</button></td></tr>
        <tr class="detail" id="detail-${c.id}"${open ? '' : ' hidden'}><td colspan="8">${detailHtml(c)}</td></tr>`;
    }).join('') : '<tr><td colspan="8">No cards yet. Add your first one above.</td></tr>');
}

// ---------- Edit ----------
async function startEdit(id) {
  const { data, error } = await sb.from('cards').select('*, parallels(*)').eq('id', id)
    .order('id', { referencedTable: 'parallels' }).single();
  if (error) return say(friendly(error), true);
  resetForm();
  $('#name').value = data.player; $('#year').value = data.year; $('#number').value = data.card_number || '';
  $('#setName').value = data.set_name; $('#subset').value = data.subset || '';
  $('#manufacturer').value = data.manufacturer || ''; $('#sport').value = data.sport; $('#notes').value = data.notes || '';
  resetPhoto($('#front'), false); resetPhoto($('#back'), false);
  setCurrent($('#front'), data.front_image_url); setCurrent($('#back'), data.back_image_url);
  (data.parallels || []).forEach(p => addParallelRow(p));
  editing = { id, front: data.front_image_url, back: data.back_image_url, parallels: data.parallels || [] };
  $('#formTitle').textContent = 'Edit card: ' + data.player;
  $('#saveBtn').textContent = 'Save changes';
  $('#cancelEdit').hidden = false;
  say('Editing. Choose a new photo only if you want to replace the current one.');
  const sec = $('#formSection'); if (sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth' });
}

// ---------- Save (add or edit) ----------
$('#cardForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sb) return say(setupError || 'Supabase is not connected. Check config.js.', true);
  const btn = $('#saveBtn'); btn.disabled = true; say('Saving...');
  const isEdit = !!editing, garbage = [];
  let id = isEdit ? editing.id : null;
  try {
    const fields = {
      player: $('#name').value.trim(), year: Number($('#year').value), card_number: $('#number').value.trim(),
      set_name: $('#setName').value.trim(), subset: $('#subset').value.trim() || null,
      manufacturer: $('#manufacturer').value.trim(), notes: $('#notes').value.trim() || null, sport: $('#sport').value };
    if (isEdit) {
      const u = await sb.from('cards').update(fields).eq('id', id); if (u.error) throw u.error;
    } else {
      const ins = await sb.from('cards').insert(fields).select('id').single(); if (ins.error) throw ins.error;
      id = ins.data.id;
    }

    const front_image_url = await resolvePhoto($('#front'), `${id}/front`, isEdit ? editing.front : null, garbage);
    const back_image_url = await resolvePhoto($('#back'), `${id}/back`, isEdit ? editing.back : null, garbage);
    const up = await sb.from('cards').update({ front_image_url, back_image_url }).eq('id', id); if (up.error) throw up.error;

    const rows = [...document.querySelectorAll('.prow')], toInsert = [], kept = new Set();
    for (const [i, row] of rows.entries()) {
      const serialOn = row.querySelector('.pserial').value === 'num', old = row._p;
      const rec = { name: row.querySelector('.pname').value.trim(),
        autographed: row.querySelector('.pauto').value === 'yes',
        serial_numbered_to: serialOn ? Number(row.querySelector('.pnum').value) : null,
        front_image_url: await resolvePhoto(row.querySelector('.pfile'), `${id}/parallel-${i}`, old ? old.front_image_url : null, garbage) };
      if (old) {
        kept.add(old.id);
        const pu = await sb.from('parallels').update(rec).eq('id', old.id); if (pu.error) throw pu.error;
      } else toInsert.push({ card_id: id, ...rec });
    }
    if (toInsert.length) { const p = await sb.from('parallels').insert(toInsert); if (p.error) throw p.error; }
    if (isEdit) {
      const gone = editing.parallels.filter(p => !kept.has(p.id));
      if (gone.length) {
        const d = await sb.from('parallels').delete().in('id', gone.map(p => p.id)); if (d.error) throw d.error;
        gone.forEach(p => p.front_image_url && garbage.push(p.front_image_url));
      }
    }
    await removeFiles(garbage);   // old photos are only deleted after everything saved
    resetForm();
    say(isEdit ? 'Changes saved.' : 'Card added.'); refresh();
  } catch (err) {
    if (!isEdit && id) await removeCard(id);   // roll back so nothing half-saved is left behind
    say((isEdit ? 'Could not save changes: ' : 'Could not save the card: ') + friendly(err), true);
  } finally { btn.disabled = false; }
});

// ---------- Buttons in the card list ----------
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.toggle) {
    const id = Number(t.dataset.toggle), row = $(`#detail-${id}`), open = row.hidden;
    row.hidden = !open; open ? expanded.add(id) : expanded.delete(id);
    t.setAttribute('aria-expanded', String(open));
    t.textContent = `${open ? 'Hide' : 'Show'} parallels (${t.dataset.count})`;
  } else if (t.dataset.edit) {
    if (sb) await startEdit(Number(t.dataset.edit));
  } else if (t.dataset.del) {
    if (!sb) return;
    const id = Number(t.dataset.del);
    if (!confirm('Delete this card, its parallels, and its photos?')) return;
    const { error } = await removeCard(id);
    if (error) return say(friendly(error), true);
    if (editing && editing.id === id) resetForm();
    expanded.delete(id); say('Deleted.'); refresh();
  }
});

refresh();
