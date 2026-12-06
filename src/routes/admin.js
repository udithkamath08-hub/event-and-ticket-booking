const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth, requireRole('ADMIN'));

function isDuplicateError(err) {
  return err?.code === 'ER_DUP_ENTRY' || String(err?.message || '').toLowerCase().includes('unique');
}

function normalizeDateTime(raw) {
  const cleaned = String(raw || '').trim().replace('T', ' ');
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(cleaned) ? `${cleaned}:00` : cleaned;
}

const ALLOWED_CATEGORIES = ['Concert', 'Workshop', 'Tech Fest', 'Sports', 'Conference', 'Cultural'];
const ALLOWED_THEMES = ['indigo', 'rose', 'emerald', 'amber', 'cyan', 'violet'];

router.get('/dashboard', async (_req, res) => {
  try {
    const eventsSummary = await db.query(
      'SELECT * FROM event_revenue_summary ORDER BY event_date ASC'
    );
    const venues = await db.query(
      'SELECT venue_id, venue_name, address, city, state, max_capacity FROM venues ORDER BY city, venue_name'
    );

    const kpis = eventsSummary.reduce(
      (acc, row) => {
        acc.totalEvents += 1;
        acc.totalTicketsSold += Number(row.tickets_sold || 0);
        acc.totalRevenue += Number(row.total_revenue || 0);
        acc.totalRefunded += Number(row.refunded_amount || 0);
        acc.remainingCapacity += Number(row.remaining_capacity || 0);
        return acc;
      },
      {
        totalEvents: 0,
        totalTicketsSold: 0,
        totalRevenue: 0,
        totalRefunded: 0,
        remainingCapacity: 0
      }
    );

    return res.json({ kpis, eventsSummary, venues });
  } catch (err) {
    console.error('Admin dashboard error:', err);
    return res.status(500).json({ error: 'Failed to load admin dashboard.' });
  }
});

router.post('/venues', async (req, res) => {
  try {
    const venueName = String(req.body.venueName || '').trim();
    const address = String(req.body.address || '').trim();
    const city = String(req.body.city || '').trim();
    const state = String(req.body.state || '').trim();
    const maxCapacity = Number(req.body.maxCapacity);

    if (!venueName || !address || !city || !state || !Number.isInteger(maxCapacity) || maxCapacity <= 0) {
      return res.status(400).json({ error: 'All venue fields and positive capacity are required.' });
    }

    const result = await db.execute(
      `INSERT INTO venues (venue_name, address, city, state, max_capacity)
       VALUES (?, ?, ?, ?, ?)`,
      [venueName, address, city, state, maxCapacity]
    );
    const venue = await db.queryOne('SELECT * FROM venues WHERE venue_id = ?', [result.insertId]);
    return res.status(201).json({ venue });
  } catch (err) {
    if (isDuplicateError(err)) {
      return res.status(409).json({ error: 'A venue with this name already exists in that city.' });
    }
    console.error('Create venue error:', err);
    return res.status(500).json({ error: 'Failed to create venue.' });
  }
});

router.post('/events', async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const category = String(req.body.category || '').trim();
    const venueId = Number(req.body.venueId);
    const eventDate = normalizeDateTime(req.body.eventDate);
    const bannerTheme = ALLOWED_THEMES.includes(req.body.bannerTheme) ? req.body.bannerTheme : 'indigo';
    const tiers = Array.isArray(req.body.tiers) ? req.body.tiers : [];

    if (!title || !description || !ALLOWED_CATEGORIES.includes(category) || !Number.isInteger(venueId) || !eventDate) {
      return res.status(400).json({ error: 'Title, description, valid category, venue, and event date are required.' });
    }
    if (tiers.length === 0) {
      return res.status(400).json({ error: 'Add at least one ticket tier.' });
    }

    for (const t of tiers) {
      const name = String(t.tierName || '').trim();
      const price = Number(t.price);
      const totalSeats = Number(t.totalSeats);
      if (!name || Number.isNaN(price) || price < 0 || !Number.isInteger(totalSeats) || totalSeats <= 0) {
        return res.status(400).json({ error: 'Each ticket tier needs a name, non-negative price, and positive seat count.' });
      }
    }

    const eventId = await db.withTransaction(async (tx) => {
      const venue = await tx.queryOne('SELECT venue_id FROM venues WHERE venue_id = ?', [venueId]);
      if (!venue) {
        const err = new Error('Selected venue does not exist.');
        err.statusCode = 404;
        throw err;
      }

      const evRes = await tx.execute(
        `INSERT INTO events (organizer_id, venue_id, title, description, category, event_date, banner_theme, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'UPCOMING')`,
        [req.user.user_id, venueId, title, description, category, eventDate, bannerTheme]
      );

      for (const t of tiers) {
        const seats = Number(t.totalSeats);
        await tx.execute(
          `INSERT INTO ticket_tiers (event_id, tier_name, price, total_seats, available_seats)
           VALUES (?, ?, ?, ?, ?)`,
          [evRes.insertId, String(t.tierName).trim(), Number(t.price), seats, seats]
        );
      }

      return evRes.insertId;
    });

    return res.status(201).json({ eventId, message: 'Event and ticket tiers created.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (isDuplicateError(err)) {
      return res.status(409).json({ error: 'Duplicate ticket tier name within the same event.' });
    }
    console.error('Create event error:', err);
    return res.status(500).json({ error: 'Failed to create event.' });
  }
});

router.put('/events/:id', async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const category = String(req.body.category || '').trim();
    const venueId = Number(req.body.venueId);
    const eventDate = normalizeDateTime(req.body.eventDate);
    const bannerTheme = ALLOWED_THEMES.includes(req.body.bannerTheme) ? req.body.bannerTheme : 'indigo';
    const status = ['UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(req.body.status)
      ? req.body.status
      : 'UPCOMING';
    const tiers = Array.isArray(req.body.tiers) ? req.body.tiers : [];

    if (!Number.isInteger(eventId) || !title || !description || !ALLOWED_CATEGORIES.includes(category) || !Number.isInteger(venueId) || !eventDate) {
      return res.status(400).json({ error: 'Valid event ID, title, description, category, venue, and date are required.' });
    }

    await db.withTransaction(async (tx) => {
      const existing = await tx.queryOne('SELECT event_id FROM events WHERE event_id = ?', [eventId]);
      if (!existing) {
        const err = new Error('Event not found.');
        err.statusCode = 404;
        throw err;
      }

      await tx.execute(
        `UPDATE events
         SET venue_id = ?, title = ?, description = ?, category = ?, event_date = ?, banner_theme = ?, status = ?
         WHERE event_id = ?`,
        [venueId, title, description, category, eventDate, bannerTheme, status, eventId]
      );

      for (const t of tiers) {
        const tierName = String(t.tierName || '').trim();
        const price = Number(t.price);
        const totalSeats = Number(t.totalSeats);
        if (!tierName || Number.isNaN(price) || price < 0 || !Number.isInteger(totalSeats) || totalSeats <= 0) {
          const err = new Error('Each tier needs a valid name, price >= 0, and totalSeats > 0.');
          err.statusCode = 400;
          throw err;
        }

        if (t.tierId) {
          const cur = await tx.queryOne(
            'SELECT tier_id, total_seats, available_seats FROM ticket_tiers WHERE tier_id = ? AND event_id = ?',
            [Number(t.tierId), eventId]
          );
          if (!cur) {
            const err = new Error(`Tier #${t.tierId} not found for this event.`);
            err.statusCode = 404;
            throw err;
          }
          const bookedSeats = Number(cur.total_seats) - Number(cur.available_seats);
          if (totalSeats < bookedSeats) {
            const err = new Error(
              `Cannot reduce "${tierName}" total seats below already-booked count (${bookedSeats}).`
            );
            err.statusCode = 409;
            throw err;
          }
          const newAvailable = totalSeats - bookedSeats;
          await tx.execute(
            `UPDATE ticket_tiers
             SET tier_name = ?, price = ?, total_seats = ?, available_seats = ?
             WHERE tier_id = ?`,
            [tierName, price, totalSeats, newAvailable, Number(t.tierId)]
          );
        } else {
          await tx.execute(
            `INSERT INTO ticket_tiers (event_id, tier_name, price, total_seats, available_seats)
             VALUES (?, ?, ?, ?, ?)`,
            [eventId, tierName, price, totalSeats, totalSeats]
          );
        }
      }
    });

    return res.json({ message: 'Event updated successfully.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Update event error:', err);
    return res.status(500).json({ error: 'Failed to update event.' });
  }
});

router.post('/events/:id/cancel', async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    await db.withTransaction(async (tx) => {
      const ev = await tx.queryOne('SELECT event_id, status FROM events WHERE event_id = ?', [eventId]);
      if (!ev) {
        const err = new Error('Event not found.');
        err.statusCode = 404;
        throw err;
      }

      await tx.execute(`UPDATE events SET status = 'CANCELLED' WHERE event_id = ?`, [eventId]);

      // Cancel active bookings for this event so trigger restores seats & refunds payments
      const activeBookings = await tx.query(
        `SELECT booking_id FROM bookings WHERE event_id = ? AND status = 'CONFIRMED'`,
        [eventId]
      );
      for (const bk of activeBookings) {
        await tx.execute(
          `UPDATE bookings SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP WHERE booking_id = ?`,
          [bk.booking_id]
        );
      }
    });

    return res.json({ message: 'Event cancelled and active bookings refunded via trigger.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Cancel event error:', err);
    return res.status(500).json({ error: 'Failed to cancel event.' });
  }
});

router.get('/events/:id/attendees', async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    const event = await db.queryOne(
      `SELECT e.event_id, e.title, e.event_date, e.status, v.venue_name, v.city
       FROM events e
       INNER JOIN venues v ON v.venue_id = e.venue_id
       WHERE e.event_id = ?`,
      [eventId]
    );
    if (!event) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const rows = await db.query(
      `SELECT
         b.booking_id, b.booking_code, b.total_amount, b.status AS booking_status, b.booked_at, b.cancelled_at,
         u.user_id, u.full_name, u.email, u.phone,
         bi.ticket_code, bi.quantity, bi.unit_price, bi.subtotal,
         tt.tier_name,
         p.payment_method, p.payment_status, p.transaction_ref
       FROM bookings b
       INNER JOIN users u ON u.user_id = b.user_id
       INNER JOIN booking_items bi ON bi.booking_id = b.booking_id
       INNER JOIN ticket_tiers tt ON tt.tier_id = bi.tier_id
       LEFT JOIN payments p ON p.booking_id = b.booking_id
       WHERE b.event_id = ?
       ORDER BY b.booked_at DESC, bi.item_id ASC`,
      [eventId]
    );

    return res.json({ event, attendees: rows });
  } catch (err) {
    console.error('Attendees error:', err);
    return res.status(500).json({ error: 'Failed to load attendee list.' });
  }
});

module.exports = router;
