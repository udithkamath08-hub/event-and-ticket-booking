const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/venues', async (_req, res) => {
  try {
    const venues = await db.query(
      'SELECT venue_id, venue_name, address, city, state, max_capacity FROM venues ORDER BY city ASC, venue_name ASC'
    );
    return res.json({ venues });
  } catch (err) {
    console.error('List venues error:', err);
    return res.status(500).json({ error: 'Failed to load venues.' });
  }
});

router.get('/events', async (req, res) => {
  try {
    const { category, city, venueId, dateFrom, dateTo, search, status } = req.query;
    const conditions = [];
    const params = [];

    if (category && category !== 'ALL') {
      conditions.push('e.category = ?');
      params.push(category);
    }
    if (city && city !== 'ALL') {
      conditions.push('v.city = ?');
      params.push(city);
    }
    if (venueId) {
      conditions.push('e.venue_id = ?');
      params.push(Number(venueId));
    }
    if (dateFrom) {
      conditions.push('DATE(e.event_date) >= DATE(?)');
      params.push(dateFrom);
    }
    if (dateTo) {
      conditions.push('DATE(e.event_date) <= DATE(?)');
      params.push(dateTo);
    }
    if (status && status !== 'ALL') {
      conditions.push('e.status = ?');
      params.push(status);
    }
    if (search && search.trim()) {
      const q = `%${search.trim().toLowerCase()}%`;
      conditions.push('(LOWER(e.title) LIKE ? OR LOWER(e.description) LIKE ? OR LOWER(v.venue_name) LIKE ? OR LOWER(v.city) LIKE ?)');
      params.push(q, q, q, q);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const events = await db.query(
      `SELECT
         e.event_id, e.organizer_id, e.venue_id, e.title, e.description,
         e.category, e.event_date, e.banner_theme, e.status, e.created_at,
         v.venue_name, v.address, v.city, v.state, v.max_capacity,
         u.full_name AS organizer_name
       FROM events e
       INNER JOIN venues v ON v.venue_id = e.venue_id
       INNER JOIN users u ON u.user_id = e.organizer_id
       ${whereClause}
       ORDER BY
         CASE e.status WHEN 'UPCOMING' THEN 1 WHEN 'ONGOING' THEN 2 WHEN 'COMPLETED' THEN 3 ELSE 4 END,
         e.event_date ASC`,
      params
    );

    if (events.length === 0) {
      return res.json({ events: [] });
    }

    const eventIds = events.map((e) => e.event_id);
    const placeholders = eventIds.map(() => '?').join(', ');
    const tiers = await db.query(
      `SELECT tier_id, event_id, tier_name, price, total_seats, available_seats
       FROM ticket_tiers
       WHERE event_id IN (${placeholders})
       ORDER BY price ASC`,
      eventIds
    );

    const tiersByEvent = new Map();
    for (const tier of tiers) {
      if (!tiersByEvent.has(tier.event_id)) {
        tiersByEvent.set(tier.event_id, []);
      }
      tiersByEvent.get(tier.event_id).push(tier);
    }

    const enriched = events.map((ev) => {
      const evTiers = tiersByEvent.get(ev.event_id) || [];
      const totalSeats = evTiers.reduce((acc, t) => acc + Number(t.total_seats), 0);
      const availableSeats = evTiers.reduce((acc, t) => acc + Number(t.available_seats), 0);
      const minPrice = evTiers.length > 0 ? Math.min(...evTiers.map((t) => Number(t.price))) : 0;
      return {
        ...ev,
        total_seats: totalSeats,
        available_seats: availableSeats,
        min_price: minPrice,
        tiers: evTiers
      };
    });

    return res.json({ events: enriched });
  } catch (err) {
    console.error('List events error:', err);
    return res.status(500).json({ error: 'Failed to load events.' });
  }
});

router.get('/events/:id', async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    const event = await db.queryOne(
      `SELECT
         e.event_id, e.organizer_id, e.venue_id, e.title, e.description,
         e.category, e.event_date, e.banner_theme, e.status, e.created_at,
         v.venue_name, v.address, v.city, v.state, v.max_capacity,
         u.full_name AS organizer_name, u.email AS organizer_email
       FROM events e
       INNER JOIN venues v ON v.venue_id = e.venue_id
       INNER JOIN users u ON u.user_id = e.organizer_id
       WHERE e.event_id = ?`,
      [eventId]
    );

    if (!event) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const tiers = await db.query(
      `SELECT tier_id, event_id, tier_name, price, total_seats, available_seats
       FROM ticket_tiers
       WHERE event_id = ?
       ORDER BY price ASC`,
      [eventId]
    );

    return res.json({ event: { ...event, tiers } });
  } catch (err) {
    console.error('Event detail error:', err);
    return res.status(500).json({ error: 'Failed to load event details.' });
  }
});

router.get('/dbms/overview', async (_req, res) => {
  try {
    const revenueView = await db.query(
      'SELECT * FROM event_revenue_summary ORDER BY event_date ASC'
    );
    const counts = await db.queryOne(
      `SELECT
         (SELECT COUNT(*) FROM users)         AS users_count,
         (SELECT COUNT(*) FROM venues)        AS venues_count,
         (SELECT COUNT(*) FROM events)        AS events_count,
         (SELECT COUNT(*) FROM ticket_tiers)  AS tiers_count,
         (SELECT COUNT(*) FROM bookings)      AS bookings_count,
         (SELECT COUNT(*) FROM booking_items) AS items_count,
         (SELECT COUNT(*) FROM payments)      AS payments_count`
    );
    return res.json({
      dbClient: db.DB_CLIENT,
      tableCounts: counts,
      eventRevenueSummary: revenueView
    });
  } catch (err) {
    console.error('DBMS overview error:', err);
    return res.status(500).json({ error: 'Failed to load DBMS view summary.' });
  }
});

module.exports = router;
