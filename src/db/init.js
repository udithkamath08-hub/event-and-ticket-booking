const fs = require('node:fs');
const path = require('node:path');
const db = require('./index');

const ADMIN_HASH = '$2a$10$sM30KEBrPLY/DS.iv5c0feqITQSCWx3YP6KRuP7aLrB5LncIGFjiu';   // Admin@123
const STUDENT_HASH = '$2a$10$2G.i4lWqSB7hPprhZQMF6.ABrj6NAvuhunLBYbBbiiaVCMnjAI3J2'; // Student@123

async function seedIfEmpty() {
  const existing = await db.queryOne('SELECT COUNT(*) AS cnt FROM users');
  if (existing && Number(existing.cnt) > 0) {
    return;
  }

  await db.withTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO users (user_id, full_name, email, password_hash, phone, role) VALUES
       (1, 'Dr. Ananya Rao (Organizer)', 'admin@eventpulse.edu', ?, '+91-98450-11223', 'ADMIN'),
       (2, 'Aarav Sharma',               'student@eventpulse.edu', ?, '+91-98765-43210', 'CUSTOMER'),
       (3, 'Meera Nair',                 'meera@college.edu',      ?, '+91-98201-77889', 'CUSTOMER'),
       (4, 'Rohan Kulkarni',             'rohan@college.edu',      ?, '+91-97112-33445', 'CUSTOMER')`,
      [ADMIN_HASH, STUDENT_HASH, STUDENT_HASH, STUDENT_HASH]
    );

    await tx.execute(
      `INSERT INTO venues (venue_id, venue_name, address, city, state, max_capacity) VALUES
       (1, 'Main Auditorium, Tech Campus',  '101 University Avenue, Sector 4',  'Bengaluru', 'Karnataka',   800),
       (2, 'Open Air Amphitheatre',         'Riverside Cultural Complex',       'Pune',      'Maharashtra', 1200),
       (3, 'Innovation Lab & Seminar Hall', 'Block C, Engineering Enclave',     'Hyderabad', 'Telangana',   250),
       (4, 'Olympic Arena Indoor Stadium',  'Sports Complex Road, Indiranagar', 'Chennai',   'Tamil Nadu',  1500)`
    );

    await tx.execute(
      `INSERT INTO events (event_id, organizer_id, venue_id, title, description, category, event_date, banner_theme, status) VALUES
       (1, 1, 1, 'Synapse Tech Fest 2026',
        'Annual national-level collegiate technology festival featuring 24-hour hackathons, AI keynotes, robotics combat, and startup pitch battles.',
        'Tech Fest', '2026-12-18 09:30:00', 'indigo', 'UPCOMING'),
       (2, 1, 2, 'Echoes Indie Music Night',
        'Live open-air concert featuring indie rock bands, acoustic sets, and campus DJ showcase under the stars with festival lighting.',
        'Concert', '2026-12-22 18:30:00', 'rose', 'UPCOMING'),
       (3, 1, 3, 'PostgreSQL & Internals Workshop',
        'Hands-on DBMS deep-dive covering B-Tree indexing, MVCC concurrency, query planner tuning, and transaction isolation levels.',
        'Workshop', '2027-01-09 10:00:00', 'emerald', 'UPCOMING'),
       (4, 1, 4, 'Inter-University Badminton & Esports Cup',
        'Championship finals across Men/Women Singles, Doubles, and Valorant collegiate LAN tournament with live commentary.',
        'Sports', '2027-01-24 08:30:00', 'amber', 'UPCOMING'),
       (5, 1, 1, 'AI & Systems Engineering Summit',
        'Full-day conference with industry architects discussing distributed databases, LLM inference systems, and cloud reliability.',
        'Conference', '2027-02-06 09:00:00', 'cyan', 'UPCOMING'),
       (6, 1, 2, 'Kalotsav Cultural Gala',
        'Evening showcase of classical fusion dance, street theatre, and fine arts exhibition celebrating regional heritage.',
        'Cultural', '2026-11-12 17:30:00', 'violet', 'COMPLETED')`
    );

    await tx.execute(
      `INSERT INTO ticket_tiers (tier_id, event_id, tier_name, price, total_seats, available_seats) VALUES
       (1,  1, 'Early Bird',     299.00, 150, 150),
       (2,  1, 'Regular',        499.00, 400, 400),
       (3,  1, 'VIP All-Access', 999.00, 100, 100),
       (4,  2, 'Lawn General',   399.00, 600, 600),
       (5,  2, 'Fan Pit',        799.00, 250, 250),
       (6,  2, 'Backstage VIP', 1499.00,  60,  60),
       (7,  3, 'Student Pass',   199.00, 160, 160),
       (8,  3, 'Pro + Cert',     449.00,  60,  60),
       (9,  4, 'Gallery Seat',   149.00, 900, 900),
       (10, 4, 'Courtside VIP',  599.00, 120, 120),
       (11, 5, 'Standard Pass',  349.00, 450, 450),
       (12, 5, 'Executive VIP',  899.00, 100, 100),
       (13, 6, 'General Entry',  249.00, 500, 500),
       (14, 6, 'Front Row VIP',  649.00, 100, 100)`
    );

    await tx.execute(
      `INSERT INTO bookings (booking_id, booking_code, user_id, event_id, total_amount, status) VALUES
       (1, 'BK-2026-1001', 2, 1, 1498.00, 'CONFIRMED'),
       (2, 'BK-2026-1002', 3, 2, 1598.00, 'CONFIRMED'),
       (3, 'BK-2026-1003', 4, 3,  449.00, 'CONFIRMED'),
       (4, 'BK-2026-1004', 2, 6,  498.00, 'CONFIRMED'),
       (5, 'BK-2026-1005', 3, 1,  999.00, 'CONFIRMED')`
    );

    // Fires AFTER INSERT trigger trg_booking_items_after_insert to decrement available_seats
    await tx.execute(
      `INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price, subtotal, ticket_code) VALUES
       (1, 2, 1, 499.00,  499.00, 'TKT-1001-A'),
       (1, 3, 1, 999.00,  999.00, 'TKT-1001-B'),
       (2, 5, 2, 799.00, 1598.00, 'TKT-1002-A'),
       (3, 8, 1, 449.00,  449.00, 'TKT-1003-A'),
       (4, 13, 2, 249.00, 498.00, 'TKT-1004-A'),
       (5, 3, 1, 999.00,  999.00, 'TKT-1005-A')`
    );

    await tx.execute(
      `INSERT INTO payments (booking_id, payment_method, payment_details, amount, payment_status, transaction_ref) VALUES
       (1, 'UPI',        'aarav@okaxis',         1498.00, 'SUCCESS', 'TXN-UPI-990101'),
       (2, 'CARD',       'VISA **** 4821',       1598.00, 'SUCCESS', 'TXN-CRD-990102'),
       (3, 'NETBANKING', 'HDFC NetBanking',       449.00, 'SUCCESS', 'TXN-NET-990103'),
       (4, 'UPI',        'aarav@okaxis',          498.00, 'SUCCESS', 'TXN-UPI-990104'),
       (5, 'CARD',       'MASTERCARD **** 7710',  999.00, 'SUCCESS', 'TXN-CRD-990105')`
    );

    // Demonstrate AFTER UPDATE cancellation trigger on seed booking #5
    await tx.execute(
      `UPDATE bookings
       SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP
       WHERE booking_id = 5`
    );
  });
}

async function initDatabase() {
  const { type, client } = db.getClient();
  if (type === 'sqlite') {
    const schemaPath = path.join(__dirname, 'sqlite-schema.sql');
    const ddl = fs.readFileSync(schemaPath, 'utf8');
    client.exec(ddl);
    await seedIfEmpty();
  } else {
    // In MySQL mode, verify connection and seed if tables exist and are empty
    await db.query('SELECT 1');
    await seedIfEmpty();
  }
}

module.exports = {
  initDatabase
};
