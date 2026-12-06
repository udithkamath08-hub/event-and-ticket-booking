-- ============================================================================
-- EventPulse: Event & Ticket Booking System
-- College DBMS Micro-Project — Standalone MySQL 8.0+ Schema
-- ============================================================================
-- NORMALIZATION SUMMARY (Up to 3NF):
--   1NF: All columns hold atomic values; no repeating groups (line items live
--        in booking_items instead of comma-separated tier lists in bookings).
--   2NF: Every table has a single-column surrogate PK, so no partial
--        dependencies on a composite key exist anywhere.
--   3NF: No transitive dependencies:
--        - Venue attributes (city, state, address, max_capacity) are isolated
--          in `venues` rather than stored redundantly inside `events`.
--        - Ticket pricing and seat inventory live in `ticket_tiers`.
--        - Payment method, status, and transaction_ref live in `payments`.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS event_booking_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE event_booking_db;

-- Clean reset for idempotent execution
DROP VIEW IF EXISTS event_revenue_summary;
DROP PROCEDURE IF EXISTS sp_create_booking;
DROP PROCEDURE IF EXISTS sp_cancel_booking;
DROP TRIGGER IF EXISTS trg_booking_items_after_insert;
DROP TRIGGER IF EXISTS trg_bookings_after_update_cancel;

DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS booking_items;
DROP TABLE IF EXISTS bookings;
DROP TABLE IF EXISTS ticket_tiers;
DROP TABLE IF EXISTS events;
DROP TABLE IF EXISTS venues;
DROP TABLE IF EXISTS users;

-- ============================================================================
-- 1. USERS TABLE
-- ============================================================================
CREATE TABLE users (
    user_id       INT AUTO_INCREMENT PRIMARY KEY,
    full_name     VARCHAR(120) NOT NULL,
    email         VARCHAR(160) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    phone         VARCHAR(20)  NULL,
    role          VARCHAR(20)  NOT NULL DEFAULT 'CUSTOMER',
    created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT uq_users_email UNIQUE (email),
    CONSTRAINT chk_users_role CHECK (role IN ('CUSTOMER', 'ADMIN'))
) ENGINE=InnoDB;

-- ============================================================================
-- 2. VENUES TABLE (Separated from events for 3NF)
-- ============================================================================
CREATE TABLE venues (
    venue_id     INT AUTO_INCREMENT PRIMARY KEY,
    venue_name   VARCHAR(160) NOT NULL,
    address      VARCHAR(255) NOT NULL,
    city         VARCHAR(100) NOT NULL,
    state        VARCHAR(100) NOT NULL,
    max_capacity INT          NOT NULL,
    created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT uq_venue_name_city UNIQUE (venue_name, city),
    CONSTRAINT chk_venues_capacity CHECK (max_capacity > 0)
) ENGINE=InnoDB;

-- ============================================================================
-- 3. EVENTS TABLE
-- ============================================================================
CREATE TABLE events (
    event_id     INT AUTO_INCREMENT PRIMARY KEY,
    organizer_id INT          NOT NULL,
    venue_id     INT          NOT NULL,
    title        VARCHAR(180) NOT NULL,
    description  TEXT         NOT NULL,
    category     VARCHAR(40)  NOT NULL,
    event_date   DATETIME     NOT NULL,
    banner_theme VARCHAR(40)  NOT NULL DEFAULT 'indigo',
    status       VARCHAR(20)  NOT NULL DEFAULT 'UPCOMING',
    created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_events_organizer
        FOREIGN KEY (organizer_id) REFERENCES users(user_id) ON DELETE CASCADE,
    CONSTRAINT fk_events_venue
        FOREIGN KEY (venue_id) REFERENCES venues(venue_id) ON DELETE CASCADE,
    CONSTRAINT chk_events_category
        CHECK (category IN ('Concert', 'Workshop', 'Tech Fest', 'Sports', 'Conference', 'Cultural')),
    CONSTRAINT chk_events_status
        CHECK (status IN ('UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED'))
) ENGINE=InnoDB;

CREATE INDEX idx_events_category ON events(category);
CREATE INDEX idx_events_date     ON events(event_date);
CREATE INDEX idx_events_venue    ON events(venue_id);

-- ============================================================================
-- 4. TICKET TIERS TABLE
-- ============================================================================
CREATE TABLE ticket_tiers (
    tier_id         INT AUTO_INCREMENT PRIMARY KEY,
    event_id        INT            NOT NULL,
    tier_name       VARCHAR(80)    NOT NULL,
    price           DECIMAL(10, 2) NOT NULL,
    total_seats     INT            NOT NULL,
    available_seats INT            NOT NULL,

    CONSTRAINT fk_tiers_event
        FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE,
    CONSTRAINT uq_event_tier_name
        UNIQUE (event_id, tier_name),
    CONSTRAINT chk_tier_price
        CHECK (price >= 0),
    CONSTRAINT chk_tier_total_seats
        CHECK (total_seats > 0),
    CONSTRAINT chk_tier_available_seats
        CHECK (available_seats >= 0 AND available_seats <= total_seats)
) ENGINE=InnoDB;

CREATE INDEX idx_tiers_event ON ticket_tiers(event_id);

-- ============================================================================
-- 5. BOOKINGS TABLE
-- ============================================================================
CREATE TABLE bookings (
    booking_id   INT AUTO_INCREMENT PRIMARY KEY,
    booking_code VARCHAR(32)    NOT NULL,
    user_id      INT            NOT NULL,
    event_id     INT            NOT NULL,
    total_amount DECIMAL(10, 2) NOT NULL,
    status       VARCHAR(20)    NOT NULL DEFAULT 'CONFIRMED',
    booked_at    TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cancelled_at TIMESTAMP      NULL DEFAULT NULL,

    CONSTRAINT uq_bookings_code UNIQUE (booking_code),
    CONSTRAINT fk_bookings_user
        FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    CONSTRAINT fk_bookings_event
        FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE,
    CONSTRAINT chk_booking_total
        CHECK (total_amount >= 0),
    CONSTRAINT chk_booking_status
        CHECK (status IN ('CONFIRMED', 'CANCELLED'))
) ENGINE=InnoDB;

CREATE INDEX idx_bookings_user  ON bookings(user_id);
CREATE INDEX idx_bookings_event ON bookings(event_id);

-- ============================================================================
-- 6. BOOKING ITEMS TABLE (Line items per ticket tier; satisfies 1NF & 3NF)
-- ============================================================================
CREATE TABLE booking_items (
    item_id     INT AUTO_INCREMENT PRIMARY KEY,
    booking_id  INT            NOT NULL,
    tier_id     INT            NOT NULL,
    quantity    INT            NOT NULL,
    unit_price  DECIMAL(10, 2) NOT NULL,
    subtotal    DECIMAL(10, 2) NOT NULL,
    ticket_code VARCHAR(40)    NOT NULL,

    CONSTRAINT uq_booking_items_ticket_code UNIQUE (ticket_code),
    CONSTRAINT fk_items_booking
        FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE,
    CONSTRAINT fk_items_tier
        FOREIGN KEY (tier_id) REFERENCES ticket_tiers(tier_id) ON DELETE CASCADE,
    CONSTRAINT chk_item_quantity   CHECK (quantity > 0),
    CONSTRAINT chk_item_unit_price CHECK (unit_price >= 0),
    CONSTRAINT chk_item_subtotal   CHECK (subtotal >= 0)
) ENGINE=InnoDB;

CREATE INDEX idx_items_booking ON booking_items(booking_id);
CREATE INDEX idx_items_tier    ON booking_items(tier_id);

-- ============================================================================
-- 7. PAYMENTS TABLE
-- ============================================================================
CREATE TABLE payments (
    payment_id      INT AUTO_INCREMENT PRIMARY KEY,
    booking_id      INT            NOT NULL,
    payment_method  VARCHAR(20)    NOT NULL,
    payment_details VARCHAR(120)   NULL,
    amount          DECIMAL(10, 2) NOT NULL,
    payment_status  VARCHAR(20)    NOT NULL DEFAULT 'SUCCESS',
    transaction_ref VARCHAR(48)    NOT NULL,
    paid_at         TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    refunded_at     TIMESTAMP      NULL DEFAULT NULL,

    CONSTRAINT uq_payments_booking UNIQUE (booking_id),
    CONSTRAINT uq_payments_tx_ref  UNIQUE (transaction_ref),
    CONSTRAINT fk_payments_booking
        FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE,
    CONSTRAINT chk_payment_method
        CHECK (payment_method IN ('UPI', 'CARD', 'NETBANKING')),
    CONSTRAINT chk_payment_amount
        CHECK (amount >= 0),
    CONSTRAINT chk_payment_status
        CHECK (payment_status IN ('SUCCESS', 'FAILED', 'REFUNDED'))
) ENGINE=InnoDB;

-- ============================================================================
-- TRIGGERS (Automated Seat Inventory & Refund Integrity)
-- ============================================================================
DELIMITER //

-- Trigger 1: Automatically decrement available_seats when a ticket item is booked.
-- If available_seats would drop below 0, chk_tier_available_seats fails and
-- rolls back the active ACID transaction.
CREATE TRIGGER trg_booking_items_after_insert
AFTER INSERT ON booking_items
FOR EACH ROW
BEGIN
    UPDATE ticket_tiers
    SET available_seats = available_seats - NEW.quantity
    WHERE tier_id = NEW.tier_id;
END//

-- Trigger 2: Automatically restore available_seats & mark payment REFUNDED
-- whenever a CONFIRMED booking transitions to CANCELLED.
CREATE TRIGGER trg_bookings_after_update_cancel
AFTER UPDATE ON bookings
FOR EACH ROW
BEGIN
    IF OLD.status <> 'CANCELLED' AND NEW.status = 'CANCELLED' THEN
        UPDATE ticket_tiers tt
        INNER JOIN booking_items bi ON bi.tier_id = tt.tier_id
        SET tt.available_seats = tt.available_seats + bi.quantity
        WHERE bi.booking_id = NEW.booking_id;

        UPDATE payments
        SET payment_status = 'REFUNDED',
            refunded_at    = CURRENT_TIMESTAMP
        WHERE booking_id = NEW.booking_id
          AND payment_status = 'SUCCESS';
    END IF;
END//

DELIMITER ;

-- ============================================================================
-- VIEW: event_revenue_summary
-- Demonstrates JOINs, GROUP BY, SUM, COUNT, and COALESCE without fan-out bugs
-- ============================================================================
CREATE VIEW event_revenue_summary AS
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

-- ============================================================================
-- STORED PROCEDURES (ACID Transaction Wrappers for Viva Demonstration)
-- ============================================================================
DELIMITER //

CREATE PROCEDURE sp_create_booking(
    IN p_user_id        INT,
    IN p_event_id       INT,
    IN p_tier_id        INT,
    IN p_quantity       INT,
    IN p_payment_method VARCHAR(20),
    IN p_payment_detail VARCHAR(120),
    IN p_booking_code   VARCHAR(32),
    IN p_ticket_code    VARCHAR(40),
    IN p_tx_ref         VARCHAR(48)
)
BEGIN
    DECLARE v_price       DECIMAL(10, 2);
    DECLARE v_avail       INT;
    DECLARE v_event_stat  VARCHAR(20);
    DECLARE v_total       DECIMAL(10, 2);
    DECLARE v_booking_id  INT;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    -- Lock the target tier row to prevent lost updates / overbooking
    SELECT tt.price, tt.available_seats, e.status
      INTO v_price, v_avail, v_event_stat
    FROM ticket_tiers tt
    INNER JOIN events e ON e.event_id = tt.event_id
    WHERE tt.tier_id = p_tier_id AND tt.event_id = p_event_id
    FOR UPDATE;

    IF v_event_stat IS NULL OR v_event_stat = 'CANCELLED' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Event is unavailable for booking.';
    END IF;

    IF v_avail < p_quantity THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Insufficient seats remaining in selected tier.';
    END IF;

    SET v_total = v_price * p_quantity;

    INSERT INTO bookings (booking_code, user_id, event_id, total_amount, status)
    VALUES (p_booking_code, p_user_id, p_event_id, v_total, 'CONFIRMED');

    SET v_booking_id = LAST_INSERT_ID();

    -- Fires trg_booking_items_after_insert to decrement available_seats
    INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price, subtotal, ticket_code)
    VALUES (v_booking_id, p_tier_id, p_quantity, v_price, v_total, p_ticket_code);

    INSERT INTO payments (booking_id, payment_method, payment_details, amount, payment_status, transaction_ref)
    VALUES (v_booking_id, p_payment_method, p_payment_detail, v_total, 'SUCCESS', p_tx_ref);

    COMMIT;
END//

CREATE PROCEDURE sp_cancel_booking(
    IN p_booking_id INT,
    IN p_user_id    INT
)
BEGIN
    DECLARE v_status VARCHAR(20);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT status INTO v_status
    FROM bookings
    WHERE booking_id = p_booking_id AND user_id = p_user_id
    FOR UPDATE;

    IF v_status IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Booking not found.';
    END IF;

    IF v_status = 'CANCELLED' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Booking is already cancelled.';
    END IF;

    -- Fires trg_bookings_after_update_cancel to restore seats & mark refund
    UPDATE bookings
    SET status = 'CANCELLED',
        cancelled_at = CURRENT_TIMESTAMP
    WHERE booking_id = p_booking_id;

    COMMIT;
END//

DELIMITER ;

-- ============================================================================
-- SAMPLE SEED DATA
-- Demo Credentials:
--   Admin   : admin@eventpulse.edu   / Admin@123
--   Customer: student@eventpulse.edu / Student@123
-- ============================================================================
INSERT INTO users (user_id, full_name, email, password_hash, phone, role) VALUES
(1, 'Dr. Ananya Rao (Organizer)', 'admin@eventpulse.edu', '$2a$10$sM30KEBrPLY/DS.iv5c0feqITQSCWx3YP6KRuP7aLrB5LncIGFjiu', '+91-98450-11223', 'ADMIN'),
(2, 'Aarav Sharma',               'student@eventpulse.edu', '$2a$10$2G.i4lWqSB7hPprhZQMF6.ABrj6NAvuhunLBYbBbiiaVCMnjAI3J2', '+91-98765-43210', 'CUSTOMER'),
(3, 'Meera Nair',                 'meera@college.edu',      '$2a$10$2G.i4lWqSB7hPprhZQMF6.ABrj6NAvuhunLBYbBbiiaVCMnjAI3J2', '+91-98201-77889', 'CUSTOMER'),
(4, 'Rohan Kulkarni',             'rohan@college.edu',      '$2a$10$2G.i4lWqSB7hPprhZQMF6.ABrj6NAvuhunLBYbBbiiaVCMnjAI3J2', '+91-97112-33445', 'CUSTOMER');

INSERT INTO venues (venue_id, venue_name, address, city, state, max_capacity) VALUES
(1, 'Main Auditorium, Tech Campus',  '101 University Avenue, Sector 4',  'Bengaluru', 'Karnataka',   800),
(2, 'Open Air Amphitheatre',         'Riverside Cultural Complex',       'Pune',      'Maharashtra', 1200),
(3, 'Innovation Lab & Seminar Hall', 'Block C, Engineering Enclave',     'Hyderabad', 'Telangana',   250),
(4, 'Olympic Arena Indoor Stadium',  'Sports Complex Road, Indiranagar', 'Chennai',   'Tamil Nadu',  1500);

INSERT INTO events (event_id, organizer_id, venue_id, title, description, category, event_date, banner_theme, status) VALUES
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
 'Cultural', '2026-11-12 17:30:00', 'violet', 'COMPLETED');

-- Note: available_seats starts equal to total_seats; inserting booking_items
-- below automatically fires trg_booking_items_after_insert to decrement them.
INSERT INTO ticket_tiers (tier_id, event_id, tier_name, price, total_seats, available_seats) VALUES
(1,  1, 'Early Bird',    299.00,  150, 150),
(2,  1, 'Regular',       499.00,  400, 400),
(3,  1, 'VIP All-Access', 999.00, 100, 100),
(4,  2, 'Lawn General',  399.00,  600, 600),
(5,  2, 'Fan Pit',       799.00,  250, 250),
(6,  2, 'Backstage VIP', 1499.00,  60,  60),
(7,  3, 'Student Pass',  199.00,  160, 160),
(8,  3, 'Pro + Cert',    449.00,   60,  60),
(9,  4, 'Gallery Seat',  149.00,  900, 900),
(10, 4, 'Courtside VIP', 599.00,  120, 120),
(11, 5, 'Standard Pass', 349.00,  450, 450),
(12, 5, 'Executive VIP', 899.00,  100, 100),
(13, 6, 'General Entry', 249.00,  500, 500),
(14, 6, 'Front Row VIP', 649.00,  100, 100);

-- Sample Bookings + Items (Trigger automatically decrements available_seats)
INSERT INTO bookings (booking_id, booking_code, user_id, event_id, total_amount, status) VALUES
(1, 'BK-2026-1001', 2, 1, 1498.00, 'CONFIRMED'),
(2, 'BK-2026-1002', 3, 2, 1598.00, 'CONFIRMED'),
(3, 'BK-2026-1003', 4, 3,  449.00, 'CONFIRMED'),
(4, 'BK-2026-1004', 2, 6,  498.00, 'CONFIRMED'),
(5, 'BK-2026-1005', 3, 1,  999.00, 'CONFIRMED');

INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price, subtotal, ticket_code) VALUES
(1, 2, 1, 499.00, 499.00, 'TKT-1001-A'),
(1, 3, 1, 999.00, 999.00, 'TKT-1001-B'),
(2, 5, 2, 799.00, 1598.00, 'TKT-1002-A'),
(3, 8, 1, 449.00,  449.00, 'TKT-1003-A'),
(4, 13, 2, 249.00, 498.00, 'TKT-1004-A'),
(5, 3, 1, 999.00, 999.00, 'TKT-1005-A');

INSERT INTO payments (booking_id, payment_method, payment_details, amount, payment_status, transaction_ref) VALUES
(1, 'UPI',        'aarav@okaxis',          1498.00, 'SUCCESS', 'TXN-UPI-990101'),
(2, 'CARD',       'VISA **** 4821',        1598.00, 'SUCCESS', 'TXN-CRD-990102'),
(3, 'NETBANKING', 'HDFC NetBanking',        449.00, 'SUCCESS', 'TXN-NET-990103'),
(4, 'UPI',        'aarav@okaxis',           498.00, 'SUCCESS', 'TXN-UPI-990104'),
(5, 'CARD',       'MASTERCARD **** 7710',   999.00, 'SUCCESS', 'TXN-CRD-990105');

-- Demonstrate Trigger 2 on seed data: cancelling booking #5 restores 1 VIP seat
-- for Synapse Tech Fest and marks payment TXN-CRD-990105 as REFUNDED.
UPDATE bookings
SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP
WHERE booking_id = 5;
