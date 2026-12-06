const state = {
  token: localStorage.getItem('ep_token') || null,
  user: null,
  events: [],
  venues: [],
  myBookings: [],
  activeView: 'explore',
  bookingFilter: 'ALL',
  filters: {
    search: '',
    category: 'ALL',
    city: 'ALL',
    dateFrom: '',
    dateTo: '',
    status: 'UPCOMING'
  },
  selectedEvent: null,
  selectedQuantities: {}
};

// ---------------- Utilities ----------------
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatCurrency(amount) {
  return `&#8377;${Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function formatDateTime(dtStr) {
  if (!dtStr) return '-';
  const normalized = dtStr.includes('T') ? dtStr : dtStr.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dtStr;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function toLocalDatetimeInput(dtStr) {
  if (!dtStr) return '';
  return dtStr.replace(' ', 'T').slice(0, 16);
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function generateQrSvg(seedText) {
  const size = 9;
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let cells = '';
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const isCorner =
        (r < 3 && c < 3) || (r < 3 && c >= size - 3) || (r >= size - 3 && c < 3);
      const bit = ((hash >> ((r * size + c) % 24)) ^ (r * 7 + c * 13)) & 1;
      if (isCorner || bit) {
        cells += `<rect x="${c * 9 + 4}" y="${r * 9 + 4}" width="8" height="8" rx="1.5" fill="#0f172a"/>`;
      }
    }
  }
  return `<svg width="90" height="90" viewBox="0 0 90 90" style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;">${cells}</svg>`;
}

// ---------------- Auth & Navigation ----------------
function updateAuthUI() {
  const guest = document.getElementById('authGuestControls');
  const userBox = document.getElementById('authUserControls');
  const navBookings = document.getElementById('navMyBookings');
  const navAdmin = document.getElementById('navAdmin');

  if (state.user) {
    guest.classList.add('hidden');
    userBox.classList.remove('hidden');
    document.getElementById('userAvatar').textContent = state.user.full_name.charAt(0).toUpperCase();
    document.getElementById('userNameDisplay').textContent = state.user.full_name;
    document.getElementById('userRoleDisplay').textContent = state.user.role;
    navBookings.classList.remove('hidden');
    if (state.user.role === 'ADMIN') {
      navAdmin.classList.remove('hidden');
    } else {
      navAdmin.classList.add('hidden');
    }
  } else {
    guest.classList.remove('hidden');
    userBox.classList.add('hidden');
    navBookings.classList.add('hidden');
    navAdmin.classList.add('hidden');
    if (state.activeView !== 'explore') {
      switchView('explore');
    }
  }
}

function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.getElementById('viewExplore').classList.toggle('hidden', viewName !== 'explore');
  document.getElementById('viewBookings').classList.toggle('hidden', viewName !== 'bookings');
  document.getElementById('viewAdmin').classList.toggle('hidden', viewName !== 'admin');

  if (viewName === 'explore') loadEvents();
  if (viewName === 'bookings') loadMyBookings();
  if (viewName === 'admin') loadAdminDashboard();
}

async function restoreSession() {
  if (!state.token) {
    updateAuthUI();
    return;
  }
  try {
    const data = await apiFetch('/api/auth/me');
    state.user = data.user;
  } catch (_) {
    state.token = null;
    state.user = null;
    localStorage.removeItem('ep_token');
  }
  updateAuthUI();
}

// ---------------- Venues & Events ----------------
async function loadVenues() {
  const data = await apiFetch('/api/venues');
  state.venues = data.venues || [];
  const citySelect = document.getElementById('filterCity');
  const cities = [...new Set(state.venues.map((v) => v.city))].sort();
  const prev = citySelect.value;
  citySelect.innerHTML =
    '<option value="ALL">All Cities</option>' +
    cities.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (cities.includes(prev)) citySelect.value = prev;
  document.getElementById('statCitiesCount').textContent = String(cities.length);
}

async function loadEvents() {
  const params = new URLSearchParams();
  if (state.filters.category !== 'ALL') params.set('category', state.filters.category);
  if (state.filters.city !== 'ALL') params.set('city', state.filters.city);
  if (state.filters.status !== 'ALL') params.set('status', state.filters.status);
  if (state.filters.dateFrom) params.set('dateFrom', state.filters.dateFrom);
  if (state.filters.dateTo) params.set('dateTo', state.filters.dateTo);
  if (state.filters.search.trim()) params.set('search', state.filters.search.trim());

  const data = await apiFetch(`/api/events?${params.toString()}`);
  state.events = data.events || [];
  renderEventsGrid();

  // Hero stats based on upcoming events
  if (state.filters.status === 'UPCOMING' && state.filters.category === 'ALL' && !state.filters.search) {
    const totalAvail = state.events.reduce((s, e) => s + Number(e.available_seats || 0), 0);
    document.getElementById('statEventsCount').textContent = String(state.events.length);
    document.getElementById('statSeatsCount').textContent = totalAvail.toLocaleString('en-IN');
  }
}

function statusBadgeHtml(status) {
  if (status === 'UPCOMING' || status === 'CONFIRMED' || status === 'SUCCESS') {
    return `<span class="badge badge-success">${escapeHtml(status)}</span>`;
  }
  if (status === 'CANCELLED' || status === 'FAILED') {
    return `<span class="badge badge-danger">${escapeHtml(status)}</span>`;
  }
  if (status === 'REFUNDED' || status === 'ONGOING') {
    return `<span class="badge badge-warning">${escapeHtml(status)}</span>`;
  }
  return `<span class="badge badge-muted">${escapeHtml(status)}</span>`;
}

function renderEventsGrid() {
  const grid = document.getElementById('eventsGrid');
  if (state.events.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">
      <h3>No events match your filters</h3>
      <p>Try clearing the category, city, or date range filters.</p>
    </div>`;
    return;
  }

  grid.innerHTML = state.events
    .map((ev) => {
      const total = Number(ev.total_seats || 0);
      const avail = Number(ev.available_seats || 0);
      const pct = total > 0 ? Math.round((avail / total) * 100) : 0;
      const isBookable = ev.status === 'UPCOMING' || ev.status === 'ONGOING';

      return `
        <article class="event-card">
          <div class="event-banner theme-${escapeHtml(ev.banner_theme || 'indigo')}">
            <div class="banner-top">
              <span class="banner-cat">${escapeHtml(ev.category)}</span>
              <span class="badge badge-light">${escapeHtml(ev.status)}</span>
            </div>
            <div class="banner-date">${escapeHtml(formatDateTime(ev.event_date))}</div>
          </div>
          <div class="event-body">
            <h3 class="event-title">${escapeHtml(ev.title)}</h3>
            <div class="event-venue">${escapeHtml(ev.venue_name)} &middot; ${escapeHtml(ev.city)}</div>
            <p class="event-desc">${escapeHtml(ev.description)}</p>
            <div class="seat-meter">
              <div class="seat-meter-label">
                <span>Live Seat Inventory</span>
                <strong>${avail} / ${total} left</strong>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${pct}%"></div>
              </div>
            </div>
            <div class="event-footer">
              <div class="price-block">
                <span>Starting from</span>
                <strong>${formatCurrency(ev.min_price)}</strong>
              </div>
              <button class="btn ${isBookable && avail > 0 ? 'btn-primary' : 'btn-ghost'} btn-sm"
                      onclick="openEventDetail(${ev.event_id})">
                ${isBookable && avail > 0 ? 'View &amp; Book' : 'View Details'}
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

// ---------------- Event Detail & Checkout ----------------
window.openEventDetail = async function openEventDetail(eventId) {
  try {
    const data = await apiFetch(`/api/events/${eventId}`);
    const ev = data.event;
    state.selectedEvent = ev;
    state.selectedQuantities = {};

    document.getElementById('detailCategoryBadge').textContent = ev.category;
    document.getElementById('detailTitle').textContent = ev.title;
    const banner = document.getElementById('detailBanner');
    banner.className = `detail-banner theme-${ev.banner_theme || 'indigo'}`;
    document.getElementById('detailDate').textContent = formatDateTime(ev.event_date);
    document.getElementById('detailDescription').textContent = ev.description;
    document.getElementById('detailVenue').textContent = `${ev.venue_name}, ${ev.city}`;
    document.getElementById('detailAddress').textContent = `${ev.address}, ${ev.state}`;
    document.getElementById('detailOrganizer').textContent = ev.organizer_name;
    document.getElementById('detailStatus').innerHTML = statusBadgeHtml(ev.status);

    renderDetailTiers();
    updateCheckoutSummary();
    openModal('eventDetailModal');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function renderDetailTiers() {
  const ev = state.selectedEvent;
  const list = document.getElementById('detailTiersList');
  const canBook = ev.status === 'UPCOMING' || ev.status === 'ONGOING';

  list.innerHTML = ev.tiers
    .map((t) => {
      const qty = state.selectedQuantities[t.tier_id] || 0;
      const avail = Number(t.available_seats);
      const maxAllow = Math.min(10, avail);
      return `
        <div class="tier-row">
          <div>
            <strong>${escapeHtml(t.tier_name)} &middot; ${formatCurrency(t.price)}</strong>
            <span class="tier-seats">${avail} of ${t.total_seats} seats available</span>
          </div>
          ${
            canBook && avail > 0
              ? `<div class="qty-stepper">
                   <button type="button" class="qty-btn" onclick="changeTierQty(${t.tier_id}, -1)">-</button>
                   <span class="qty-val">${qty}</span>
                   <button type="button" class="qty-btn" onclick="changeTierQty(${t.tier_id}, 1, ${maxAllow})">+</button>
                 </div>`
              : `<span class="badge badge-muted">${avail === 0 ? 'Sold Out' : ev.status}</span>`
          }
        </div>
      `;
    })
    .join('');
}

window.changeTierQty = function changeTierQty(tierId, delta, maxAllow = 10) {
  const cur = state.selectedQuantities[tierId] || 0;
  const next = Math.max(0, Math.min(maxAllow, cur + delta));
  if (next === 0) {
    delete state.selectedQuantities[tierId];
  } else {
    state.selectedQuantities[tierId] = next;
  }
  renderDetailTiers();
  updateCheckoutSummary();
};

function updateCheckoutSummary() {
  const ev = state.selectedEvent;
  if (!ev) return;
  let totalCount = 0;
  let totalPrice = 0;
  for (const t of ev.tiers) {
    const qty = state.selectedQuantities[t.tier_id] || 0;
    totalCount += qty;
    totalPrice += qty * Number(t.price);
  }
  document.getElementById('checkoutCount').textContent = String(totalCount);
  document.getElementById('checkoutTotal').innerHTML = formatCurrency(totalPrice);
  const btn = document.getElementById('confirmBookingBtn');
  if (totalCount === 0) {
    btn.disabled = true;
    btn.textContent = 'Select Tickets to Continue';
  } else if (!state.user) {
    btn.disabled = false;
    btn.textContent = `Sign In to Pay ₹${totalPrice.toFixed(2)}`;
  } else {
    btn.disabled = false;
    btn.innerHTML = `Pay ${formatCurrency(totalPrice)} &amp; Book`;
  }
}

async function submitBooking() {
  const ev = state.selectedEvent;
  if (!ev) return;
  if (!state.user) {
    openModal('authModal');
    showToast('Please sign in or register to complete your booking.', 'error');
    return;
  }
  const items = Object.entries(state.selectedQuantities).map(([tierId, quantity]) => ({
    tierId: Number(tierId),
    quantity
  }));
  if (items.length === 0) return;

  const paymentMethod = document.querySelector('input[name="payMethod"]:checked').value;
  const paymentDetails = document.getElementById('paymentDetailInput').value.trim() || paymentMethod;

  const btn = document.getElementById('confirmBookingBtn');
  btn.disabled = true;
  btn.textContent = 'Processing ACID Transaction...';

  try {
    const data = await apiFetch('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        eventId: ev.event_id,
        items,
        paymentMethod,
        paymentDetails
      })
    });
    closeModal('eventDetailModal');
    showToast(data.message || 'Booking confirmed!');
    await loadEvents();
    openETicketModal(data.booking);
  } catch (err) {
    showToast(err.message, 'error');
    // Reload live seat counts in case seats ran out concurrently
    await openEventDetail(ev.event_id);
  }
}

// ---------------- E-Ticket Modal & My Bookings ----------------
window.openETicketModal = function openETicketModal(b) {
  const itemsHtml = (b.items || [])
    .map(
      (it) => `
      <div class="eticket-item-row">
        <div>
          <strong>${escapeHtml(it.tier_name)}</strong> &times; ${it.quantity}
          <div class="mono" style="color:var(--text-subtle);">Code: ${escapeHtml(it.ticket_code)}</div>
        </div>
        <strong>${formatCurrency(it.subtotal)}</strong>
      </div>`
    )
    .join('');

  document.getElementById('ticketModalBody').innerHTML = `
    <div class="eticket" id="printableTicket">
      <div class="eticket-head theme-${escapeHtml(b.banner_theme || 'indigo')}">
        <div>
          <span class="badge badge-light">${escapeHtml(b.category)}</span>
          <h4>${escapeHtml(b.event_title)}</h4>
          <div style="font-size:0.84rem;opacity:0.92;">${escapeHtml(formatDateTime(b.event_date))}</div>
        </div>
        <div>${statusBadgeHtml(b.status)}</div>
      </div>

      <div class="eticket-body">
        <div class="eticket-grid">
          <div><span>Booking Ref</span><strong class="mono">${escapeHtml(b.booking_code)}</strong></div>
          <div><span>Attendee</span><strong>${escapeHtml(b.customer_name || state.user?.full_name || 'Guest')}</strong></div>
          <div><span>Venue</span><strong>${escapeHtml(b.venue_name)}, ${escapeHtml(b.city)}</strong></div>
          <div><span>Payment</span><strong>${escapeHtml(b.payment_method)} (${escapeHtml(b.payment_status)})</strong></div>
          <div><span>Transaction Ref</span><strong class="mono">${escapeHtml(b.transaction_ref)}</strong></div>
          <div><span>Total Paid</span><strong>${formatCurrency(b.total_amount)}</strong></div>
        </div>
        ${generateQrSvg(b.booking_code)}
      </div>

      <div class="eticket-divider"></div>
      <div class="eticket-items">
        <div style="font-size:0.78rem;color:var(--text-subtle);font-weight:700;text-transform:uppercase;margin-bottom:6px;">
          Ticket Items
        </div>
        ${itemsHtml}
      </div>
    </div>
    <div class="modal-footer-actions" style="margin-top:16px;">
      <button class="btn btn-ghost" onclick="window.print()">Print E-Ticket</button>
      <button class="btn btn-primary" onclick="closeModal('ticketModal')">Done</button>
    </div>
  `;
  openModal('ticketModal');
};

async function loadMyBookings() {
  if (!state.user) return;
  try {
    const data = await apiFetch('/api/bookings/my');
    state.myBookings = data.bookings || [];
    renderMyBookings();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderMyBookings() {
  const container = document.getElementById('myBookingsList');
  const now = new Date();

  const filtered = state.myBookings.filter((b) => {
    const evDate = new Date((b.event_date || '').replace(' ', 'T'));
    if (state.bookingFilter === 'CANCELLED') return b.status === 'CANCELLED';
    if (state.bookingFilter === 'UPCOMING') return b.status === 'CONFIRMED' && evDate >= now;
    if (state.bookingFilter === 'PAST') return b.status === 'CONFIRMED' && evDate < now;
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <h3>No bookings in this view</h3>
      <p>Explore upcoming events to book your first e-ticket pass.</p>
    </div>`;
    return;
  }

  container.innerHTML = filtered
    .map((b) => {
      const itemsHtml = (b.items || [])
        .map(
          (i) =>
            `<span class="item-chip">${escapeHtml(i.tier_name)} &times; ${i.quantity} (${escapeHtml(i.ticket_code)})</span>`
        )
        .join('');

      return `
        <div class="booking-card">
          <div class="booking-main">
            <div class="action-group" style="align-items:center;">
              <span class="mono" style="font-weight:700;color:var(--primary);">${escapeHtml(b.booking_code)}</span>
              ${statusBadgeHtml(b.status)}
              ${statusBadgeHtml(b.payment_status || 'SUCCESS')}
            </div>
            <h3>${escapeHtml(b.event_title)}</h3>
            <div class="booking-meta">
              <span>${escapeHtml(formatDateTime(b.event_date))}</span>
              <span>${escapeHtml(b.venue_name)}, ${escapeHtml(b.city)}</span>
              <span>Paid via ${escapeHtml(b.payment_method)} (${escapeHtml(b.transaction_ref)})</span>
            </div>
            <div class="booking-items-chips">${itemsHtml}</div>
          </div>
          <div class="booking-side">
            <div class="booking-price">${formatCurrency(b.total_amount)}</div>
            <div class="action-group">
              <button class="btn btn-secondary btn-sm" onclick='viewBookingTicket(${b.booking_id})'>View E-Ticket</button>
              ${
                b.status === 'CONFIRMED'
                  ? `<button class="btn btn-danger btn-sm" onclick="cancelMyBooking(${b.booking_id}, '${escapeHtml(b.booking_code)}')">Cancel &amp; Refund</button>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

window.viewBookingTicket = function viewBookingTicket(bookingId) {
  const b = state.myBookings.find((x) => x.booking_id === bookingId);
  if (b) openETicketModal(b);
};

window.cancelMyBooking = async function cancelMyBooking(bookingId, code) {
  if (!confirm(`Cancel booking ${code}? The SQL trigger will restore seats and mark payment as REFUNDED.`)) {
    return;
  }
  try {
    const data = await apiFetch(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
    showToast(data.message);
    await loadMyBookings();
    await loadEvents();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

// ---------------- Admin Dashboard ----------------
async function loadAdminDashboard() {
  if (!state.user || state.user.role !== 'ADMIN') return;
  try {
    const data = await apiFetch('/api/admin/dashboard');
    state.venues = data.venues || state.venues;

    const k = data.kpis;
    document.getElementById('adminKpis').innerHTML = `
      <div class="kpi-card"><span>Total Events</span><strong>${k.totalEvents}</strong></div>
      <div class="kpi-card"><span>Tickets Sold</span><strong>${k.totalTicketsSold}</strong></div>
      <div class="kpi-card"><span>Net Confirmed Revenue</span><strong style="color:var(--success);">${formatCurrency(k.totalRevenue)}</strong></div>
      <div class="kpi-card"><span>Refunded Amount</span><strong style="color:var(--warning);">${formatCurrency(k.totalRefunded)}</strong></div>
      <div class="kpi-card"><span>Remaining Seats</span><strong>${k.remainingCapacity}</strong></div>
    `;

    const tbody = document.getElementById('adminEventsTbody');
    tbody.innerHTML = data.eventsSummary
      .map(
        (ev) => `
        <tr>
          <td>
            <strong>${escapeHtml(ev.title)}</strong>
            <div style="font-size:0.76rem;color:var(--text-subtle);">${escapeHtml(ev.category)}</div>
          </td>
          <td>${escapeHtml(ev.venue_name)}<div style="font-size:0.76rem;color:var(--text-subtle);">${escapeHtml(ev.city)}</div></td>
          <td>${escapeHtml(formatDateTime(ev.event_date))}</td>
          <td>${statusBadgeHtml(ev.event_status)}</td>
          <td><strong>${ev.tickets_sold}</strong> / ${ev.total_capacity} <span style="color:var(--text-subtle);font-size:0.76rem;">(${ev.remaining_capacity} left)</span></td>
          <td><strong>${formatCurrency(ev.total_revenue)}</strong></td>
          <td>${formatCurrency(ev.refunded_amount)}</td>
          <td>
            <div class="action-group">
              <button class="btn btn-ghost btn-xs" onclick="openAttendeesModal(${ev.event_id})">Attendees</button>
              <button class="btn btn-secondary btn-xs" onclick="openEditEventModal(${ev.event_id})">Edit</button>
              ${
                ev.event_status !== 'CANCELLED'
                  ? `<button class="btn btn-danger btn-xs" onclick="cancelAdminEvent(${ev.event_id}, '${escapeHtml(ev.title)}')">Cancel</button>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function populateVenueSelect(selectedId = null) {
  const sel = document.getElementById('adminEvVenue');
  sel.innerHTML = state.venues
    .map(
      (v) =>
        `<option value="${v.venue_id}" ${Number(selectedId) === v.venue_id ? 'selected' : ''}>${escapeHtml(v.venue_name)} (${escapeHtml(v.city)})</option>`
    )
    .join('');
}

function addAdminTierRow(tier = { tier_id: '', tier_name: '', price: '', total_seats: '' }) {
  const container = document.getElementById('adminTiersContainer');
  const row = document.createElement('div');
  row.className = 'admin-tier-row';
  row.innerHTML = `
    <input type="hidden" class="tier-id-input" value="${escapeHtml(tier.tier_id || '')}" />
    <input type="text" class="tier-name-input" required placeholder="Tier Name (e.g. VIP)" value="${escapeHtml(tier.tier_name || '')}" />
    <input type="number" class="tier-price-input" required min="0" step="0.01" placeholder="Price (₹)" value="${escapeHtml(tier.price ?? '')}" />
    <input type="number" class="tier-seats-input" required min="1" placeholder="Total Seats" value="${escapeHtml(tier.total_seats ?? '')}" />
    <button type="button" class="btn btn-danger btn-xs remove-tier-btn" ${tier.tier_id ? 'disabled title="Existing tier cannot be deleted directly"' : ''}>&times;</button>
  `;
  row.querySelector('.remove-tier-btn').addEventListener('click', () => {
    if (container.children.length > 1) row.remove();
  });
  container.appendChild(row);
}

function openCreateEventModal() {
  document.getElementById('adminEventModalTitle').textContent = 'Create New Event';
  document.getElementById('adminEventId').value = '';
  document.getElementById('adminEvTitle').value = '';
  document.getElementById('adminEvCategory').value = 'Tech Fest';
  document.getElementById('adminEvDesc').value = '';
  document.getElementById('adminEvDate').value = '2027-02-15T10:00';
  document.getElementById('adminEvTheme').value = 'indigo';
  document.getElementById('adminStatusRow').classList.add('hidden');
  populateVenueSelect();
  const container = document.getElementById('adminTiersContainer');
  container.innerHTML = '';
  addAdminTierRow({ tier_name: 'Regular', price: 299, total_seats: 150 });
  addAdminTierRow({ tier_name: 'VIP', price: 799, total_seats: 50 });
  openModal('adminEventModal');
}

window.openEditEventModal = async function openEditEventModal(eventId) {
  try {
    const data = await apiFetch(`/api/events/${eventId}`);
    const ev = data.event;
    document.getElementById('adminEventModalTitle').textContent = `Edit Event #${ev.event_id}`;
    document.getElementById('adminEventId').value = ev.event_id;
    document.getElementById('adminEvTitle').value = ev.title;
    document.getElementById('adminEvCategory').value = ev.category;
    document.getElementById('adminEvDesc').value = ev.description;
    document.getElementById('adminEvDate').value = toLocalDatetimeInput(ev.event_date);
    document.getElementById('adminEvTheme').value = ev.banner_theme || 'indigo';
    document.getElementById('adminEvStatus').value = ev.status;
    document.getElementById('adminStatusRow').classList.remove('hidden');
    populateVenueSelect(ev.venue_id);

    const container = document.getElementById('adminTiersContainer');
    container.innerHTML = '';
    ev.tiers.forEach((t) => addAdminTierRow(t));
    openModal('adminEventModal');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.cancelAdminEvent = async function cancelAdminEvent(eventId, title) {
  if (!confirm(`Cancel "${title}"? All confirmed bookings for this event will be cancelled and refunded automatically.`)) {
    return;
  }
  try {
    const data = await apiFetch(`/api/admin/events/${eventId}/cancel`, { method: 'POST' });
    showToast(data.message);
    await loadAdminDashboard();
    await loadEvents();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.openAttendeesModal = async function openAttendeesModal(eventId) {
  try {
    const data = await apiFetch(`/api/admin/events/${eventId}/attendees`);
    document.getElementById('attendeesModalTitle').textContent = data.event.title;
    const body = document.getElementById('attendeesModalBody');

    if (!data.attendees || data.attendees.length === 0) {
      body.innerHTML = `<div class="empty-state"><h3>No bookings yet for this event.</h3></div>`;
    } else {
      body.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Booking Code</th>
                <th>Attendee</th>
                <th>Tier &amp; Qty</th>
                <th>Ticket Code</th>
                <th>Subtotal</th>
                <th>Payment</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${data.attendees
                .map(
                  (a) => `
                  <tr>
                    <td class="mono">${escapeHtml(a.booking_code)}</td>
                    <td><strong>${escapeHtml(a.full_name)}</strong><div style="font-size:0.76rem;color:var(--text-subtle);">${escapeHtml(a.email)}</div></td>
                    <td>${escapeHtml(a.tier_name)} &times; ${a.quantity}</td>
                    <td class="mono">${escapeHtml(a.ticket_code)}</td>
                    <td>${formatCurrency(a.subtotal)}</td>
                    <td>${escapeHtml(a.payment_method)} ${statusBadgeHtml(a.payment_status)}</td>
                    <td>${statusBadgeHtml(a.booking_status)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }
    openModal('attendeesModal');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

// ---------------- Viva Modal ----------------
async function loadVivaLiveView() {
  try {
    const data = await apiFetch('/api/dbms/overview');
    const c = data.tableCounts;
    document.getElementById('vivaLiveCounts').innerHTML = `
      <span class="count-pill">DB: ${escapeHtml(data.dbClient.toUpperCase())}</span>
      <span class="count-pill">users: ${c.users_count}</span>
      <span class="count-pill">venues: ${c.venues_count}</span>
      <span class="count-pill">events: ${c.events_count}</span>
      <span class="count-pill">ticket_tiers: ${c.tiers_count}</span>
      <span class="count-pill">bookings: ${c.bookings_count}</span>
      <span class="count-pill">booking_items: ${c.items_count}</span>
      <span class="count-pill">payments: ${c.payments_count}</span>
    `;
    document.getElementById('vivaLiveViewBody').innerHTML = (data.eventRevenueSummary || [])
      .map(
        (r) => `
        <tr>
          <td class="mono">${r.event_id}</td>
          <td><strong>${escapeHtml(r.title)}</strong></td>
          <td>${escapeHtml(r.city)}</td>
          <td>${statusBadgeHtml(r.event_status)}</td>
          <td>${r.tickets_sold} / ${r.total_capacity}</td>
          <td>${r.confirmed_bookings}</td>
          <td>${r.cancelled_bookings}</td>
          <td><strong>${formatCurrency(r.total_revenue)}</strong></td>
          <td>${formatCurrency(r.refunded_amount)}</td>
        </tr>`
      )
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------------- Event Listeners ----------------
document.addEventListener('DOMContentLoaded', async () => {
  // Close modal buttons & backdrop click
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  // Nav switching
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('brandHome').addEventListener('click', () => switchView('explore'));

  // Auth modal controls
  document.getElementById('openAuthBtn').addEventListener('click', () => openModal('authModal'));
  document.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.auth-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const isLogin = tab.dataset.authtab === 'login';
      document.getElementById('loginForm').classList.toggle('hidden', !isLogin);
      document.getElementById('registerForm').classList.toggle('hidden', isLogin);
      document.getElementById('authModalTitle').textContent = isLogin
        ? 'Sign In to EventPulse'
        : 'Create Customer Account';
    });
  });

  document.getElementById('fillCustomerDemo').addEventListener('click', () => {
    document.getElementById('loginEmail').value = 'student@eventpulse.edu';
    document.getElementById('loginPassword').value = 'Student@123';
  });
  document.getElementById('fillAdminDemo').addEventListener('click', () => {
    document.getElementById('loginEmail').value = 'admin@eventpulse.edu';
    document.getElementById('loginPassword').value = 'Admin@123';
  });

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: document.getElementById('loginEmail').value,
          password: document.getElementById('loginPassword').value
        })
      });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem('ep_token', data.token);
      updateAuthUI();
      updateCheckoutSummary();
      closeModal('authModal');
      showToast(`Welcome back, ${data.user.full_name}!`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: document.getElementById('regName').value,
          email: document.getElementById('regEmail').value,
          phone: document.getElementById('regPhone').value,
          password: document.getElementById('regPassword').value
        })
      });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem('ep_token', data.token);
      updateAuthUI();
      updateCheckoutSummary();
      closeModal('authModal');
      showToast(`Account created for ${data.user.full_name}!`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', () => {
    state.token = null;
    state.user = null;
    localStorage.removeItem('ep_token');
    updateAuthUI();
    showToast('Signed out.');
  });

  // Filters
  let searchTimer = null;
  document.getElementById('filterSearch').addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadEvents, 220);
  });
  document.getElementById('filterCity').addEventListener('change', (e) => {
    state.filters.city = e.target.value;
    loadEvents();
  });
  document.getElementById('filterDateFrom').addEventListener('change', (e) => {
    state.filters.dateFrom = e.target.value;
    loadEvents();
  });
  document.getElementById('filterDateTo').addEventListener('change', (e) => {
    state.filters.dateTo = e.target.value;
    loadEvents();
  });
  document.getElementById('filterStatus').addEventListener('change', (e) => {
    state.filters.status = e.target.value;
    loadEvents();
  });
  document.getElementById('categoryPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document.querySelectorAll('#categoryPills .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.filters.category = pill.dataset.cat;
    loadEvents();
  });
  document.getElementById('resetFiltersBtn').addEventListener('click', () => {
    state.filters = { search: '', category: 'ALL', city: 'ALL', dateFrom: '', dateTo: '', status: 'UPCOMING' };
    document.getElementById('filterSearch').value = '';
    document.getElementById('filterCity').value = 'ALL';
    document.getElementById('filterDateFrom').value = '';
    document.getElementById('filterDateTo').value = '';
    document.getElementById('filterStatus').value = 'UPCOMING';
    document.querySelectorAll('#categoryPills .pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.cat === 'ALL');
    });
    loadEvents();
  });

  // Checkout payment method switch
  document.querySelectorAll('input[name="payMethod"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      document.querySelectorAll('.pay-option').forEach((lbl) => {
        lbl.classList.toggle('active', lbl.querySelector('input').checked);
      });
      const input = document.getElementById('paymentDetailInput');
      if (radio.value === 'UPI') {
        input.value = 'student@okaxis';
        input.placeholder = 'Enter UPI ID (e.g. name@okaxis)';
      } else if (radio.value === 'CARD') {
        input.value = 'VISA **** 4242';
        input.placeholder = 'Simulated Card Last 4 / Label';
      } else {
        input.value = 'SBI NetBanking';
        input.placeholder = 'Bank Name';
      }
    });
  });

  document.getElementById('confirmBookingBtn').addEventListener('click', submitBooking);

  // My bookings tabs
  document.getElementById('bookingFilterTabs').addEventListener('click', (e) => {
    const chip = e.target.closest('.tab-chip');
    if (!chip) return;
    document.querySelectorAll('#bookingFilterTabs .tab-chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.bookingFilter = chip.dataset.bfilter;
    renderMyBookings();
  });

  // Admin controls
  document.getElementById('refreshAdminBtn').addEventListener('click', loadAdminDashboard);
  document.getElementById('openCreateEventBtn').addEventListener('click', openCreateEventModal);
  document.getElementById('openVenueModalBtn').addEventListener('click', () => openModal('venueModal'));
  document.getElementById('addTierRowBtn').addEventListener('click', () => addAdminTierRow());

  document.getElementById('adminEventForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const eventId = document.getElementById('adminEventId').value;
    const tiers = [...document.querySelectorAll('#adminTiersContainer .admin-tier-row')].map((row) => {
      const tid = row.querySelector('.tier-id-input').value;
      return {
        tierId: tid ? Number(tid) : null,
        tierName: row.querySelector('.tier-name-input').value,
        price: Number(row.querySelector('.tier-price-input').value),
        totalSeats: Number(row.querySelector('.tier-seats-input').value)
      };
    });

    const payload = {
      title: document.getElementById('adminEvTitle').value,
      category: document.getElementById('adminEvCategory').value,
      description: document.getElementById('adminEvDesc').value,
      venueId: Number(document.getElementById('adminEvVenue').value),
      eventDate: document.getElementById('adminEvDate').value,
      bannerTheme: document.getElementById('adminEvTheme').value,
      status: document.getElementById('adminEvStatus').value,
      tiers
    };

    try {
      if (eventId) {
        await apiFetch(`/api/admin/events/${eventId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        showToast('Event updated successfully!');
      } else {
        await apiFetch('/api/admin/events', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        showToast('Event and ticket tiers created!');
      }
      closeModal('adminEventModal');
      await loadAdminDashboard();
      await loadEvents();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('venueForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/venues', {
        method: 'POST',
        body: JSON.stringify({
          venueName: document.getElementById('vName').value,
          address: document.getElementById('vAddress').value,
          city: document.getElementById('vCity').value,
          state: document.getElementById('vState').value,
          maxCapacity: Number(document.getElementById('vCap').value)
        })
      });
      closeModal('venueModal');
      document.getElementById('venueForm').reset();
      showToast('Venue added!');
      await loadVenues();
      await loadAdminDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Viva modal
  document.getElementById('openVivaBtn').addEventListener('click', () => {
    openModal('vivaModal');
    loadVivaLiveView();
  });
  document.getElementById('vivaTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.viva-tab');
    if (!tab) return;
    document.querySelectorAll('.viva-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.vivatab;
    document.querySelectorAll('.viva-panel').forEach((p) => p.classList.add('hidden'));
    document.getElementById(`vivaPanel-${target}`).classList.remove('hidden');
    if (target === 'liveview') loadVivaLiveView();
  });

  // Initial load
  await restoreSession();
  await loadVenues();
  await loadEvents();
});
