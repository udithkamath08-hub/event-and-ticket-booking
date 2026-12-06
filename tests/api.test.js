const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Default to an isolated SQLite test database unless DB_CLIENT=mysql is explicitly set
const isMysqlTest = (process.env.DB_CLIENT || '').toLowerCase() === 'mysql';
const testDbPath = path.join(__dirname, '..', 'data', 'test-eventpulse.db');
if (!isMysqlTest) {
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  process.env.DB_CLIENT = 'sqlite';
  process.env.SQLITE_PATH = testDbPath;
}

const { startServer } = require('../server');
const db = require('../src/db');

async function request(baseUrl, pathName, options = {}) {
  const res = await fetch(`${baseUrl}${pathName}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function runTests() {
  const server = await startServer(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & seed verification
    const health = await request(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');

    const overview = await request(baseUrl, '/api/dbms/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.tableCounts.users_count, 4);
    assert.equal(overview.body.tableCounts.events_count, 6);
    // Seed booking #5 was cancelled in init.js, proving AFTER UPDATE trigger restored VIP seat 100 -> 99 (from bk #1)
    const ev1Summary = overview.body.eventRevenueSummary.find((r) => r.event_id === 1);
    assert.equal(Number(ev1Summary.tickets_sold), 2);
    assert.equal(Number(ev1Summary.cancelled_bookings), 1);
    assert.equal(Number(ev1Summary.refunded_amount), 999);

    // 2. Demo Admin login & RBAC check
    const adminLogin = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@eventpulse.edu', password: 'Admin@123' })
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.user.role, 'ADMIN');
    const adminToken = adminLogin.body.token;

    // 3. Register new customer & enforce duplicate email rejection (UNIQUE constraint)
    const reg = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Test Student',
        email: 'teststudent@college.edu',
        phone: '+91-90000-00001',
        password: 'Password123'
      })
    });
    assert.equal(reg.status, 201);
    const custToken = reg.body.token;

    const dupReg = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Test Student',
        email: 'teststudent@college.edu',
        password: 'Password123'
      })
    });
    assert.equal(dupReg.status, 409);

    // Customer cannot access Admin dashboard (403)
    const forbiddenAdmin = await request(baseUrl, '/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${custToken}` }
    });
    assert.equal(forbiddenAdmin.status, 403);

    // 4. Admin creates a limited-capacity event (5 seats) to test ACID & trigger
    const createEv = await request(baseUrl, '/api/admin/events', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'DBMS Concurrency Lab',
        category: 'Workshop',
        description: 'Testing ACID booking rollback and triggers.',
        venueId: 3,
        eventDate: '2027-03-10 14:00:00',
        bannerTheme: 'emerald',
        tiers: [{ tierName: 'Lab Seat', price: 250, totalSeats: 5 }]
      })
    });
    assert.equal(createEv.status, 201);
    const newEventId = createEv.body.eventId;

    const evDetail = await request(baseUrl, `/api/events/${newEventId}`);
    assert.equal(evDetail.status, 200);
    const tierId = evDetail.body.event.tiers[0].tier_id;
    assert.equal(evDetail.body.event.tiers[0].available_seats, 5);

    // 5. Book 3 seats -> AFTER INSERT trigger should decrement available_seats from 5 to 2
    const bookOk = await request(baseUrl, '/api/bookings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({
        eventId: newEventId,
        items: [{ tierId, quantity: 3 }],
        paymentMethod: 'UPI',
        paymentDetails: 'test@okaxis'
      })
    });
    assert.equal(bookOk.status, 201);
    const bookingId = bookOk.body.booking.booking_id;
    assert.equal(bookOk.body.booking.total_amount, 750);

    const afterBook = await request(baseUrl, `/api/events/${newEventId}`);
    assert.equal(afterBook.body.event.tiers[0].available_seats, 2);

    // 6. Attempt to overbook 3 seats when only 2 left -> ROLLBACK must keep available_seats = 2
    const overbook = await request(baseUrl, '/api/bookings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({
        eventId: newEventId,
        items: [{ tierId, quantity: 3 }],
        paymentMethod: 'CARD',
        paymentDetails: 'VISA **** 1234'
      })
    });
    assert.equal(overbook.status, 409);

    const afterRollback = await request(baseUrl, `/api/events/${newEventId}`);
    assert.equal(afterRollback.body.event.tiers[0].available_seats, 2);

    // 7. Cancel booking -> AFTER UPDATE trigger must restore seats 2 -> 5 and mark payment REFUNDED
    const cancelRes = await request(baseUrl, `/api/bookings/${bookingId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custToken}` }
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.booking.status, 'CANCELLED');
    assert.equal(cancelRes.body.booking.payment_status, 'REFUNDED');

    const afterCancel = await request(baseUrl, `/api/events/${newEventId}`);
    assert.equal(afterCancel.body.event.tiers[0].available_seats, 5);

    // 8. Admin attendee roster check
    const attendeesRes = await request(baseUrl, `/api/admin/events/${newEventId}/attendees`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(attendeesRes.status, 200);
    assert.equal(attendeesRes.body.attendees.length, 1);
    assert.equal(attendeesRes.body.attendees[0].payment_status, 'REFUNDED');

    console.log('ALL DBMS & FULL-STACK API TESTS PASSED!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.closeDatabase();
    if (!isMysqlTest) {
      for (const suffix of ['', '-wal', '-shm']) {
        const f = `${testDbPath}${suffix}`;
        if (fs.existsSync(f)) {
          try {
            fs.unlinkSync(f);
          } catch (_) {}
        }
      }
    }
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
