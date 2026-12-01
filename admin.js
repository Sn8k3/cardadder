const BUCKET = 'card-images';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const ext = f => (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';

function say(text, bad) { const m = $('#msg'); m.textContent = text; m.className = bad ? 'bad' : 'ok'; }

// Parallel rows. Wired first so the button works even if the Supabase setup below fails.
function addParallelRow() {
  const row = document.createElement('div');
  row.className = 'prow';
  row.innerHTML = `<label>Parallel<input class="pname" required placeholder="Silver Prizm"></label>
    <label>Front photo<input class="pfile" type="file" accept="image/*" required></label>
    <label>Autographed
      <select class="pauto"><option value="no">No</option><option value="yes">Yes</option></select></label>
    <label>Serial numbered
      <select class="pserial"><option value="none">None</option><option value="num">Numbered to</option></select></label>
    <label class="pnumwrap">Numbered to (print run)
      <input class="pnum" type="number" min="1" step="1" placeholder="e.g. 99" disabled></label>
    <button type="button" class="ghost">Remove</button>`;
  const serial = row.querySelector('.pserial'), num = row.querySelector('.pnum');
  serial.addEventListener('change', () => {
    const on = serial.value === 'num';
    num.disabled = !on; num.required = on; if (!on) num.value = '';
  });
  row.querySelector('button').addEventListener('click', () => row.remove());
  $('#parallels').append(row);
}
$('#addParallel').addEventListener('click', addParallelRow);

// Supabase setup
const friendly = err => /failed to fetch|networkerror|load failed/i.test(err.message || String(err))
  ? "Can't reach Supabase. Check SUPABASE_URL in config.js, that your project isn't paused, and that an ad blocker isn't blocking it."
  : (err.message || String(err));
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

async function upload(path, file) {
  const { error } = await sb.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw error;
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

async function removeCard(id) {
  const { data: files } = await sb.storage.from(BUCKET).list(String(id));
  if (files && files.length) await sb.storage.from(BUCKET).remove(files.map(f => `${id}/${f.name}`));
  return sb.from('cards').delete().eq('id', id);   // parallels are deleted with it
}

async function refresh() {
  if (!sb) return;
  const { data, error } = await sb.from('cards')
    .select('id, player, year, card_number, set_name, subset, manufacturer, front_image_url, parallels(name)')
    .order('id', { ascending: false });
  if (error) return say(friendly(error), true);
  $('#cardsTable').innerHTML = '<tr><th></th><th>Name</th><th>Year</th><th>#</th><th>Set / subset</th><th>Manufacturer</th><th>Parallels</th><th></th></tr>' +
    (data.length ? data.map(c => `<tr>
      <td>${c.front_image_url ? `<img src="${esc(c.front_image_url)}" alt="">` : ''}</td>
      <td>${esc(c.player)}</td><td>${c.year}</td><td>${esc(c.card_number)}</td>
      <td>${esc(c.set_name)}${c.subset ? ' / ' + esc(c.subset) : ''}</td><td>${esc(c.manufacturer)}</td>
      <td>${c.parallels.length}</td>
      <td><button class="del" data-del="${c.id}">Delete</button></td></tr>`).join('')
      : '<tr><td colspan="8">No cards yet. Add your first one above.</td></tr>');
}

$('#cardForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sb) return say(setupError || 'Supabase is not connected. Check config.js.', true);
  const form = e.target, btn = $('#saveBtn'); btn.disabled = true; say('Saving card and uploading photos...');
  let id = null;
  try {
    const ins = await sb.from('cards').insert({
      player: $('#name').value.trim(), year: Number($('#year').value), card_number: $('#number').value.trim(),
      set_name: $('#setName').value.trim(), subset: $('#subset').value.trim() || null,
      manufacturer: $('#manufacturer').value.trim(), notes: $('#notes').value.trim() || null,
      sport: $('#sport').value }).select('id').single();
    if (ins.error) throw ins.error;
    id = ins.data.id;

    const front = $('#front').files[0], back = $('#back').files[0];
    const front_image_url = await upload(`${id}/front.${ext(front)}`, front);
    const back_image_url = await upload(`${id}/back.${ext(back)}`, back);
    const up = await sb.from('cards').update({ front_image_url, back_image_url }).eq('id', id);
    if (up.error) throw up.error;

    const rows = [...document.querySelectorAll('.prow')], parallels = [];
    for (const [i, row] of rows.entries()) {
      const file = row.querySelector('.pfile').files[0];
      const serialOn = row.querySelector('.pserial').value === 'num';
      parallels.push({ card_id: id, name: row.querySelector('.pname').value.trim(),
        autographed: row.querySelector('.pauto').value === 'yes',
        serial_numbered_to: serialOn ? Number(row.querySelector('.pnum').value) : null,
        front_image_url: await upload(`${id}/parallel-${i + 1}.${ext(file)}`, file) });
    }
    if (parallels.length) { const p = await sb.from('parallels').insert(parallels); if (p.error) throw p.error; }

    form.reset(); $('#parallels').innerHTML = '';
    say('Card added.'); refresh();
  } catch (err) {
    if (id) await removeCard(id);   // roll back so nothing half-saved is left behind
    say('Could not save the card: ' + friendly(err), true);
  } finally { btn.disabled = false; }
});

document.addEventListener('click', async e => {
  const id = e.target.dataset.del; if (!id || !sb) return;
  if (!confirm('Delete this card, its parallels, and its photos?')) return;
  const { error } = await removeCard(Number(id));
  error ? say(friendly(error), true) : (say('Deleted.'), refresh());
});

refresh();
