require('dotenv').config();
const path = require('node:path');
const express = require('express');
const { initDatabase } = require('./src/db/init');
const db = require('./src/db');

const authRoutes = require('./src/routes/auth');
const eventsRoutes = require('./src/routes/events');
const bookingsRoutes = require('./src/routes/bookings');
const adminRoutes = require('./src/routes/admin');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', async (_req, res) => {
  try {
    await db.queryOne('SELECT 1 AS ok');
    return res.json({ status: 'ok', dbClient: db.DB_CLIENT });
  } catch (err) {
    console.error('Healthcheck DB error:', err);
    return res.status(503).json({ status: 'error', dbClient: db.DB_CLIENT });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api', eventsRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use('/api/admin', adminRoutes);

// SPA fallback for unknown non-API routes
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found.' });
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function startServer(port = PORT, host = HOST) {
  await initDatabase();
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      const actualPort = server.address().port;
      console.log(`EventPulse running at http://${host === '0.0.0.0' ? 'localhost' : host}:${actualPort} (DB: ${db.DB_CLIENT})`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  let activeServer = null;

  const shutdown = async (signal) => {
    console.log(`\nReceived ${signal}, shutting down gracefully...`);
    if (activeServer) {
      await new Promise((resolve) => activeServer.close(resolve));
    }
    await db.closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  startServer()
    .then((server) => {
      activeServer = server;
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

module.exports = { app, startServer };
