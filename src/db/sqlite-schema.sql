-- ============================================================================
-- EventPulse: SQLite Runtime Schema (mirrors standalone MySQL schema.sql 1:1)
-- Used for zero-config local execution via Node.js built-in node:sqlite
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    user_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name     TEXT    NOT NULL,
    email         TEXT    NOT NULL UNIQUE,
    password_hash TEXT    NOT NULL,
    phone         TEXT,
    role          TEXT    NOT NULL DEFAULT 'CUSTOMER' CHECK (role IN ('CUSTOMER', 'ADMIN')),
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS venues (
    venue_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    venue_name   TEXT    NOT NULL,
    address      TEXT    NOT NULL,
    city         TEXT    NOT NULL,
    state        TEXT    NOT NULL,
    max_capacity INTEGER NOT NULL CHECK (max_capacity > 0),
    created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE (venue_name, city)
);

CREATE TABLE IF NOT EXISTS events (
    event_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    venue_id     INTEGER NOT NULL REFERENCES venues(venue_id) ON DELETE CASCADE,
    title        TEXT    NOT NULL,
    description  TEXT    NOT NULL,
    category     TEXT    NOT NULL CHECK (category IN ('Concert', 'Workshop', 'Tech Fest', 'Sports', 'Conference', 'Cultural')),
    event_date   TEXT    NOT NULL,
    banner_theme TEXT    NOT NULL DEFAULT 'indigo',
    status       TEXT    NOT NULL DEFAULT 'UPCOMING' CHECK (status IN ('UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED')),
    created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_category ON events(category);
CREATE INDEX IF NOT EXISTS idx_events_date     ON events(event_date);
CREATE INDEX IF NOT EXISTS idx_events_venue    ON events(venue_id);

CREATE TABLE IF NOT EXISTS ticket_tiers (
    tier_id         INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id        INTEGER NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
    tier_name       TEXT    NOT NULL,
    price           REAL    NOT NULL CHECK (price >= 0),
    total_seats     INTEGER NOT NULL CHECK (total_seats > 0),
    available_seats INTEGER NOT NULL CHECK (available_seats >= 0 AND available_seats <= total_seats),
    UNIQUE (event_id, tier_name)
);

CREATE INDEX IF NOT EXISTS idx_tiers_event ON ticket_tiers(event_id);

CREATE TABLE IF NOT EXISTS bookings (
    booking_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_code TEXT    NOT NULL UNIQUE,
    user_id      INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    event_id     INTEGER NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
    total_amount REAL    NOT NULL CHECK (total_amount >= 0),
    status       TEXT    NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED', 'CANCELLED')),
    booked_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    cancelled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_bookings_user  ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_event ON bookings(event_id);

CREATE TABLE IF NOT EXISTS booking_items (
    item_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id  INTEGER NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
    tier_id     INTEGER NOT NULL REFERENCES ticket_tiers(tier_id) ON DELETE CASCADE,
    quantity    INTEGER NOT NULL CHECK (quantity > 0),
    unit_price  REAL    NOT NULL CHECK (unit_price >= 0),
    subtotal    REAL    NOT NULL CHECK (subtotal >= 0),
    ticket_code TEXT    NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_items_booking ON booking_items(booking_id);
CREATE INDEX IF NOT EXISTS idx_items_tier    ON booking_items(tier_id);

CREATE TABLE IF NOT EXISTS payments (
    payment_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id      INTEGER NOT NULL UNIQUE REFERENCES bookings(booking_id) ON DELETE CASCADE,
    payment_method  TEXT    NOT NULL CHECK (payment_method IN ('UPI', 'CARD', 'NETBANKING')),
    payment_details TEXT,
    amount          REAL    NOT NULL CHECK (amount >= 0),
    payment_status  TEXT    NOT NULL DEFAULT 'SUCCESS' CHECK (payment_status IN ('SUCCESS', 'FAILED', 'REFUNDED')),
    transaction_ref TEXT    NOT NULL UNIQUE,
    paid_at         TEXT    NOT NULL DEFAULT (datetime('now')),
    refunded_at     TEXT
);

-- Trigger 1: Automatically decrement available_seats on ticket purchase
CREATE TRIGGER IF NOT EXISTS trg_booking_items_after_insert
AFTER INSERT ON booking_items
FOR EACH ROW
BEGIN
    UPDATE ticket_tiers
    SET available_seats = available_seats - NEW.quantity
    WHERE tier_id = NEW.tier_id;
END;

-- Trigger 2: Automatically restore available_seats & mark payment REFUNDED on cancellation
CREATE TRIGGER IF NOT EXISTS trg_bookings_after_update_cancel
AFTER UPDATE OF status ON bookings
FOR EACH ROW
WHEN OLD.status != 'CANCELLED' AND NEW.status = 'CANCELLED'
BEGIN
    UPDATE ticket_tiers
    SET available_seats = available_seats + (
        SELECT COALESCE(SUM(bi.quantity), 0)
        FROM booking_items bi
        WHERE bi.booking_id = NEW.booking_id
          AND bi.tier_id = ticket_tiers.tier_id
    )
    WHERE tier_id IN (
        SELECT tier_id FROM booking_items WHERE booking_id = NEW.booking_id
    );

    UPDATE payments
    SET payment_status = 'REFUNDED',
        refunded_at    = datetime('now')
    WHERE booking_id = NEW.booking_id
      AND payment_status = 'SUCCESS';
END;

-- View: event_revenue_summary
CREATE VIEW IF NOT EXISTS event_revenue_summary AS
SELECT
    e.event_id,
    e.title,
    e.category,
    e.event_date,
    e.status AS event_status,
    v.venue_name,
    v.city,
    COALESCE(t.total_capacity, 0)      AS total_capacity,
    COALESCE(t.remaining_capacity, 0)  AS remaining_capacity,
    COALESCE(s.tickets_sold, 0)        AS tickets_sold,
    COALESCE(b.confirmed_bookings, 0)  AS confirmed_bookings,
    COALESCE(b.cancelled_bookings, 0)  AS cancelled_bookings,
    COALESCE(b.total_revenue, 0.00)    AS total_revenue,
    COALESCE(b.refunded_amount, 0.00)  AS refunded_amount
FROM events e
INNER JOIN venues v ON v.venue_id = e.venue_id
LEFT JOIN (
    SELECT
        event_id,
        SUM(total_seats)     AS total_capacity,
        SUM(available_seats) AS remaining_capacity
    FROM ticket_tiers
    GROUP BY event_id
) t ON t.event_id = e.event_id
LEFT JOIN (
    SELECT
        bk.event_id,
        COUNT(CASE WHEN bk.status = 'CONFIRMED' THEN 1 END) AS confirmed_bookings,
        COUNT(CASE WHEN bk.status = 'CANCELLED' THEN 1 END) AS cancelled_bookings,
        SUM(CASE WHEN bk.status = 'CONFIRMED' THEN bk.total_amount ELSE 0 END) AS total_revenue,
        SUM(CASE WHEN p.payment_status = 'REFUNDED' THEN p.amount ELSE 0 END) AS refunded_amount
    FROM bookings bk
    LEFT JOIN payments p ON p.booking_id = bk.booking_id
    GROUP BY bk.event_id
) b ON b.event_id = e.event_id
LEFT JOIN (
    SELECT
        bk.event_id,
        SUM(CASE WHEN bk.status = 'CONFIRMED' THEN bi.quantity ELSE 0 END) AS tickets_sold
    FROM bookings bk
    INNER JOIN booking_items bi ON bi.booking_id = bk.booking_id
    GROUP BY bk.event_id
) s ON s.event_id = e.event_id;
