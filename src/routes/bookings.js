const crypto = require('node:crypto');
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

function genCode(prefix) {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/**
 * POST /api/bookings
 * Executes an explicit ACID transaction:
 *   BEGIN -> lock/check event & tier inventory -> INSERT bookings ->
 *   INSERT booking_items (fires trg_booking_items_after_insert) ->
 *   INSERT payments -> COMMIT (or ROLLBACK on constraint/stock failure).
 */
router.post('/', requireAuth, async (req, res) => {
  try {
    const eventId = Number(req.body.eventId);
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    const paymentMethod = String(req.body.paymentMethod || '').toUpperCase();
    const paymentDetails = String(req.body.paymentDetails || '').trim() || paymentMethod;

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Valid eventId is required.' });
    }
    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'Select at least one ticket tier and quantity.' });
    }
    if (!['UPI', 'CARD', 'NETBANKING'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Payment method must be UPI, CARD, or NETBANKING.' });
    }

    // Merge duplicate tierIds cleanly
    const qtyByTier = new Map();
    for (const item of rawItems) {
      const tierId = Number(item.tierId);
      const quantity = Number(item.quantity);
      if (!Number.isInteger(tierId) || tierId <= 0 || !Number.isInteger(quantity) || quantity <= 0) {
        return res.status(400).json({ error: 'Each ticket item requires a valid tierId and positive integer quantity.' });
      }
      if (quantity > 10) {
        return res.status(400).json({ error: 'Maximum 10 tickets per tier per booking.' });
      }
      qtyByTier.set(tierId, (qtyByTier.get(tierId) || 0) + quantity);
    }

    const bookingResult = await db.withTransaction(async (tx) => {
      const event = await tx.queryOne(
        'SELECT event_id, title, status, event_date FROM events WHERE event_id = ?',
        [eventId]
      );
      if (!event) {
        const err = new Error('Event not found.');
        err.statusCode = 404;
        throw err;
      }
      if (event.status === 'CANCELLED' || event.status === 'COMPLETED') {
        const err = new Error(`Cannot book tickets for a ${event.status.toLowerCase()} event.`);
        err.statusCode = 409;
        throw err;
      }

      const lockClause = tx.isMysql ? 'FOR UPDATE' : '';
      const lineItems = [];
      let totalAmount = 0;

      for (const [tierId, quantity] of qtyByTier.entries()) {
        const tier = await tx.queryOne(
          `SELECT tier_id, event_id, tier_name, price, total_seats, available_seats
           FROM ticket_tiers
           WHERE tier_id = ? AND event_id = ? ${lockClause}`,
          [tierId, eventId]
        );
        if (!tier) {
          const err = new Error(`Ticket tier #${tierId} does not belong to this event.`);
          err.statusCode = 404;
          throw err;
        }
        if (Number(tier.available_seats) < quantity) {
          const err = new Error(
            `Only ${tier.available_seats} seat(s) left in "${tier.tier_name}". Transaction rolled back.`
          );
          err.statusCode = 409;
          throw err;
        }

        const unitPrice = Number(tier.price);
        const subtotal = Number((unitPrice * quantity).toFixed(2));
        totalAmount = Number((totalAmount + subtotal).toFixed(2));
        lineItems.push({
          tier_id: tier.tier_id,
          tier_name: tier.tier_name,
          quantity,
          unit_price: unitPrice,
          subtotal,
          ticket_code: genCode('TKT')
        });
      }

      const bookingCode = genCode('BK');
      const txRef = genCode(`TXN-${paymentMethod.slice(0, 3)}`);

      const bkRes = await tx.execute(
        `INSERT INTO bookings (booking_code, user_id, event_id, total_amount, status)
         VALUES (?, ?, ?, ?, 'CONFIRMED')`,
        [bookingCode, req.user.user_id, eventId, totalAmount]
      );
      const bookingId = bkRes.insertId;

      for (const line of lineItems) {
        // Fires trg_booking_items_after_insert to decrement ticket_tiers.available_seats
        await tx.execute(
          `INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price, subtotal, ticket_code)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [bookingId, line.tier_id, line.quantity, line.unit_price, line.subtotal, line.ticket_code]
        );
      }

      await tx.execute(
        `INSERT INTO payments (booking_id, payment_method, payment_details, amount, payment_status, transaction_ref)
         VALUES (?, ?, ?, ?, 'SUCCESS', ?)`,
        [bookingId, paymentMethod, paymentDetails, totalAmount, txRef]
      );

      return bookingId;
    });

    const created = await fetchBookingWithDetails(bookingResult);
    return res.status(201).json({
      message: 'Booking confirmed via ACID transaction & seat trigger.',
      booking: created
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Booking transaction error:', err);
    return res.status(500).json({ error: 'Booking transaction failed and was rolled back.' });
  }
});

router.get('/my', requireAuth, async (req, res) => {
  try {
    const bookings = await db.query(
      `SELECT
         b.booking_id, b.booking_code, b.user_id, b.event_id, b.total_amount,
         b.status, b.booked_at, b.cancelled_at,
         e.title AS event_title, e.category, e.event_date, e.banner_theme, e.status AS event_status,
         v.venue_name, v.address, v.city, v.state,
         p.payment_id, p.payment_method, p.payment_details, p.payment_status,
         p.transaction_ref, p.paid_at, p.refunded_at
       FROM bookings b
       INNER JOIN events e ON e.event_id = b.event_id
       INNER JOIN venues v ON v.venue_id = e.venue_id
       LEFT JOIN payments p ON p.booking_id = b.booking_id
       WHERE b.user_id = ?
       ORDER BY b.booked_at DESC, b.booking_id DESC`,
      [req.user.user_id]
    );

    if (bookings.length === 0) {
      return res.json({ bookings: [] });
    }

    const ids = bookings.map((b) => b.booking_id);
    const placeholders = ids.map(() => '?').join(', ');
    const items = await db.query(
      `SELECT bi.item_id, bi.booking_id, bi.tier_id, bi.quantity, bi.unit_price, bi.subtotal, bi.ticket_code,
              tt.tier_name
       FROM booking_items bi
       INNER JOIN ticket_tiers tt ON tt.tier_id = bi.tier_id
       WHERE bi.booking_id IN (${placeholders})
       ORDER BY bi.item_id ASC`,
      ids
    );

    const itemsByBooking = new Map();
    for (const item of items) {
      if (!itemsByBooking.has(item.booking_id)) {
        itemsByBooking.set(item.booking_id, []);
      }
      itemsByBooking.get(item.booking_id).push(item);
    }

    const result = bookings.map((b) => ({
      ...b,
      items: itemsByBooking.get(b.booking_id) || []
    }));

    return res.json({ bookings: result });
  } catch (err) {
    console.error('My bookings error:', err);
    return res.status(500).json({ error: 'Failed to load your bookings.' });
  }
});

/**
 * POST /api/bookings/:id/cancel
 * Updates bookings.status = 'CANCELLED' inside an ACID transaction,
 * which fires trg_bookings_after_update_cancel to restore seats and mark refund.
 */
router.post('/:id/cancel', requireAuth, async (req, res) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    await db.withTransaction(async (tx) => {
      const lockClause = tx.isMysql ? 'FOR UPDATE' : '';
      const booking = await tx.queryOne(
        `SELECT booking_id, user_id, status FROM bookings WHERE booking_id = ? ${lockClause}`,
        [bookingId]
      );

      if (!booking) {
        const err = new Error('Booking not found.');
        err.statusCode = 404;
        throw err;
      }
      if (booking.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
        const err = new Error('You are not authorized to cancel this booking.');
        err.statusCode = 403;
        throw err;
      }
      if (booking.status === 'CANCELLED') {
        const err = new Error('Booking is already cancelled.');
        err.statusCode = 409;
        throw err;
      }

      // Fires trg_bookings_after_update_cancel -> restores available_seats & sets payment REFUNDED
      await tx.execute(
        `UPDATE bookings
         SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP
         WHERE booking_id = ?`,
        [bookingId]
      );
    });

    const updated = await fetchBookingWithDetails(bookingId);
    return res.json({
      message: 'Booking cancelled. Seats restored & payment marked REFUNDED via SQL trigger.',
      booking: updated
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Cancel booking error:', err);
    return res.status(500).json({ error: 'Failed to cancel booking.' });
  }
});

async function fetchBookingWithDetails(bookingId) {
  const booking = await db.queryOne(
    `SELECT
       b.booking_id, b.booking_code, b.user_id, b.event_id, b.total_amount,
       b.status, b.booked_at, b.cancelled_at,
       u.full_name AS customer_name, u.email AS customer_email,
       e.title AS event_title, e.category, e.event_date, e.banner_theme, e.status AS event_status,
       v.venue_name, v.address, v.city, v.state,
       p.payment_id, p.payment_method, p.payment_details, p.payment_status,
       p.transaction_ref, p.paid_at, p.refunded_at
     FROM bookings b
     INNER JOIN users u ON u.user_id = b.user_id
     INNER JOIN events e ON e.event_id = b.event_id
     INNER JOIN venues v ON v.venue_id = e.venue_id
     LEFT JOIN payments p ON p.booking_id = b.booking_id
     WHERE b.booking_id = ?`,
    [bookingId]
  );
  if (!booking) return null;

  const items = await db.query(
    `SELECT bi.item_id, bi.booking_id, bi.tier_id, bi.quantity, bi.unit_price, bi.subtotal, bi.ticket_code,
            tt.tier_name
     FROM booking_items bi
     INNER JOIN ticket_tiers tt ON tt.tier_id = bi.tier_id
     WHERE bi.booking_id = ?
     ORDER BY bi.item_id ASC`,
    [bookingId]
  );

  return { ...booking, items };
}

module.exports = router;
