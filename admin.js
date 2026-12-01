const BUCKET = 'card-images';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const ext = f => (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';

function say(text, bad) { const m = $('#msg'); m.textContent = text; m.className = bad ? 'bad' : 'ok'; }

// Parallel rows. Wired first so the button works even if the Supabase setup below fails.
function addParallelRow() {
  const row = document.createElement('div');
  row.className = 'prow';
  row.innerHTML = `<label>Parallel name<input class="pname" required placeholder="Silver Prizm"></label>
    <label>Front photo<input class="pfile" type="file" accept="image/*" required></label>
    <button type="button" class="ghost">Remove</button>`;
  row.querySelector('button').addEventListener('click', () => row.remove());
  $('#parallels').append(row);
}
$('#addParallel').addEventListener('click', addParallelRow);

// Supabase setup
let sb = null;
try {
  sb = supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY);
} catch (err) {
  say('Cannot connect to Supabase. Check that config.js has your project URL and anon key, and that you are online.', true);
}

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
  if (error) return say(error.message, true);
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
  if (!sb) return say('Supabase is not connected. Check config.js.', true);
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
      parallels.push({ card_id: id, name: row.querySelector('.pname').value.trim(),
        front_image_url: await upload(`${id}/parallel-${i + 1}.${ext(file)}`, file) });
    }
    if (parallels.length) { const p = await sb.from('parallels').insert(parallels); if (p.error) throw p.error; }

    form.reset(); $('#parallels').innerHTML = '';
    say('Card added.'); refresh();
  } catch (err) {
    if (id) await removeCard(id);   // roll back so nothing half-saved is left behind
    say('Could not save the card: ' + (err.message || err), true);
  } finally { btn.disabled = false; }
});

document.addEventListener('click', async e => {
  const id = e.target.dataset.del; if (!id || !sb) return;
  if (!confirm('Delete this card, its parallels, and its photos?')) return;
  const { error } = await removeCard(Number(id));
  error ? say(error.message, true) : (say('Deleted.'), refresh());
});

refresh();
