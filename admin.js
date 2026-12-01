const sb = supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY);
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

function say(text, bad) { const m = $('#msg'); m.textContent = text; m.className = bad ? 'bad' : 'ok'; }
function showApp(on) {
  $('#login').classList.toggle('hidden', on);
  $('#app').classList.toggle('hidden', !on);
  $('#logout').classList.toggle('hidden', !on);
}

async function refresh() {
  const cards = await sb.from('cards').select('id, player, year, set_name, sport').order('id', { ascending: false });
  if (cards.error) return say(cards.error.message, true);
  $('#cardSelect').innerHTML = cards.data.map(c => `<option value="${c.id}">${esc(c.player)} - ${c.year} ${esc(c.set_name)}</option>`).join('');
  $('#cardsTable').innerHTML = '<tr><th>Player</th><th>Year</th><th>Set</th><th>Sport</th><th></th></tr>' +
    cards.data.map(c => `<tr><td>${esc(c.player)}</td><td>${c.year}</td><td>${esc(c.set_name)}</td><td>${c.sport}</td>
      <td><button class="del" data-del="cards:${c.id}">Delete</button></td></tr>`).join('');

  const ls = await sb.from('listings').select('id, condition, price, qty, cards(player, year), sellers(name)')
    .order('created_at', { ascending: false }).limit(25);
  if (ls.error) return say(ls.error.message, true);
  $('#listingsTable').innerHTML = '<tr><th>Card</th><th>Seller</th><th>Condition</th><th>Price</th><th>Qty</th><th></th></tr>' +
    ls.data.map(l => `<tr><td>${esc(l.cards.player)} ${l.cards.year}</td><td>${esc(l.sellers.name)}</td><td>${esc(l.condition)}</td>
      <td>$${Number(l.price).toFixed(2)}</td><td>${l.qty}</td><td><button class="del" data-del="listings:${l.id}">Delete</button></td></tr>`).join('');
}

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $('#email').value, password: $('#password').value });
  if (error) return say(error.message, true);
  say(''); showApp(true); refresh();
});
$('#logout').onclick = async () => { await sb.auth.signOut(); showApp(false); };

$('#cardForm').addEventListener('submit', async e => {
  e.preventDefault();
  const { error } = await sb.from('cards').insert({
    player: $('#player').value.trim(), year: Number($('#year').value),
    set_name: $('#setName').value.trim(), sport: $('#sport').value });
  if (error) return say(error.message, true);
  e.target.reset(); say('Card added.'); refresh();
});

$('#listingForm').addEventListener('submit', async e => {
  e.preventDefault();
  const seller = await sb.from('sellers').upsert({ name: $('#seller').value.trim() }, { onConflict: 'name' }).select().single();
  if (seller.error) return say(seller.error.message, true);
  const { error } = await sb.from('listings').insert({
    card_id: Number($('#cardSelect').value), seller_id: seller.data.id, condition: $('#condition').value.trim(),
    price: Number($('#price').value), qty: Number($('#qty').value) });
  if (error) return say(error.message, true);
  say('Listing added.'); refresh();
});

document.addEventListener('click', async e => {
  const d = e.target.dataset.del; if (!d) return;
  const [table, id] = d.split(':');
  if (!confirm(`Delete this ${table.slice(0, -1)}?${table === 'cards' ? ' Its listings are deleted too.' : ''}`)) return;
  const { error } = await sb.from(table).delete().eq('id', Number(id));
  error ? say(error.message, true) : (say('Deleted.'), refresh());
});

sb.auth.getSession().then(({ data }) => { if (data.session) { showApp(true); refresh(); } });
