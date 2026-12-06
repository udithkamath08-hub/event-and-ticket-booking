# EventPulse — Event & Ticket Booking System (DBMS Micro-Project)

A full-stack relational **Event & Ticket Booking System** built for a college DBMS micro-project. It pairs a modern responsive web interface with a Node.js/Express backend and a **3NF normalized SQL schema** featuring constraints, ACID transactions, automated triggers, views, and stored procedures.

---

## 1. Quick Start (Zero-Config Local Run)

By default, the application uses Node.js 24's built-in `node:sqlite` engine with an identical 3NF schema, triggers, `CHECK`/`UNIQUE`/`FOREIGN KEY ON DELETE CASCADE` constraints, and `event_revenue_summary` view—so it runs immediately with **zero external DB setup**.

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.

### Demo Credentials
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin / Organizer** | `admin@eventpulse.edu` | `Admin@123` |
| **Customer (Student)** | `student@eventpulse.edu` | `Student@123` |

---

## 2. Running Against MySQL 8.0+

The standalone [`schema.sql`](./schema.sql) file is written for **MySQL 8.0+** and contains every `CREATE TABLE`, `CHECK`, `UNIQUE`, `ON DELETE CASCADE`, `TRIGGER`, `VIEW`, `STORED PROCEDURE`, and seed `INSERT`.

### Option A: Docker Compose (App + MySQL 8.0 Together)
```bash
docker compose up --build
```
This automatically starts **MySQL 8.0** pre-loaded with `schema.sql` and starts the Node.js server connected to MySQL on **http://localhost:3000**.

### Option B: Local or Cloud MySQL (Railway, Aiven, RDS, etc.)
If you point the app to an empty MySQL database (`MYSQL_URL` or `DB_CLIENT=mysql`), `src/db/init.js` automatically creates all 7 tables, triggers, `event_revenue_summary` view, and demo seed data on first startup. (Or load [`schema.sql`](./schema.sql) manually with `mysql -u root -p < schema.sql` to also include the stored procedures.)

Copy `.env.example` to `.env` and configure:
```env
DB_CLIENT=mysql
MYSQL_HOST=localhost
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_password
MYSQL_DATABASE=event_booking_db
```
Then run:
```bash
npm start
```

---

## 3. Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    users ||--o{ events : "organizes (organizer_id)"
    venues ||--o{ events : "hosts (venue_id)"
    events ||--|{ ticket_tiers : "offers (event_id)"
    users ||--o{ bookings : "places (user_id)"
    events ||--o{ bookings : "booked for (event_id)"
    bookings ||--|{ booking_items : "contains (booking_id)"
    ticket_tiers ||--o{ booking_items : "allocates (tier_id)"
    bookings ||--|| payments : "settled by (booking_id)"
```

---

## 4. Database Normalization (1NF &rarr; 3NF)

1. **First Normal Form (1NF):**
   - Every attribute stores an atomic value.
   - Instead of storing multiple tiers or ticket codes as comma-separated values inside `bookings`, each line item is stored as an individual row in `booking_items`.
2. **Second Normal Form (2NF):**
   - Already in 1NF, and every relation uses a single-column surrogate primary key (`user_id`, `venue_id`, `event_id`, `tier_id`, `booking_id`, `item_id`, `payment_id`), eliminating partial dependencies on composite keys.
3. **Third Normal Form (3NF):**
   - Already in 2NF, with all transitive dependencies eliminated:
     - **Venues separated from Events:** `city`, `state`, `address`, and `max_capacity` depend on `venue_id`, not `event_id`. Keeping them in `venues` avoids update/insertion anomalies.
     - **Ticket Tiers separated from Events/Bookings:** Tier pricing and `available_seats` depend on `tier_id`.
     - **Payments separated from Bookings:** `payment_method`, `payment_status`, and `transaction_ref` depend on `payment_id` / `booking_id`.

---

## 5. Mandatory DBMS Concepts Implemented

### A. Relational Constraints
- **Primary Keys:** Auto-increment surrogate keys on all 7 tables.
- **Foreign Keys with `ON DELETE CASCADE`:** `events` &rarr; `users`/`venues`, `ticket_tiers` &rarr; `events`, `bookings` &rarr; `users`/`events`, `booking_items` &rarr; `bookings`/`ticket_tiers`, `payments` &rarr; `bookings`.
- **`UNIQUE` Constraints:** `users(email)`, `venues(venue_name, city)`, `ticket_tiers(event_id, tier_name)`, `bookings(booking_code)`, `booking_items(ticket_code)`, `payments(booking_id)`, `payments(transaction_ref)`.
- **`CHECK` Constraints:** `available_seats >= 0 AND available_seats <= total_seats`, `total_seats > 0`, `price >= 0`, `quantity > 0`, `total_amount >= 0`, `role IN ('CUSTOMER','ADMIN')`, `payment_method IN ('UPI','CARD','NETBANKING')`.

### B. ACID Transaction Management (Preventing Overbooking)
When `POST /api/bookings` runs:
1. Starts an explicit transaction (`BEGIN IMMEDIATE` in SQLite / `START TRANSACTION` + `SELECT ... FOR UPDATE` row locks in MySQL).
2. Validates event status and `available_seats >= requested_quantity`. If insufficient, throws and executes **`ROLLBACK`**.
3. Inserts into `bookings`, `booking_items` (triggering seat decrement), and `payments`.
4. Executes **`COMMIT`** only if all steps and `CHECK` constraints succeed.

### C. SQL Triggers
- **`trg_booking_items_after_insert` (`AFTER INSERT` on `booking_items`):** Automatically decrements `ticket_tiers.available_seats` by `NEW.quantity`. Combined with `CHECK (available_seats >= 0)`, concurrent overselling is blocked at the database layer.
- **`trg_bookings_after_update_cancel` (`AFTER UPDATE` on `bookings`):** When `status` transitions from `'CONFIRMED'` to `'CANCELLED'`, automatically restores `available_seats` in `ticket_tiers` and updates `payments.payment_status = 'REFUNDED'`.

### D. SQL View (`event_revenue_summary`)
Uses `INNER JOIN`, `LEFT JOIN`, `GROUP BY`, `SUM`, `COUNT`, and `COALESCE` to summarize `total_capacity`, `remaining_capacity`, `tickets_sold`, `confirmed_bookings`, `cancelled_bookings`, `total_revenue`, and `refunded_amount` per event without join fan-out inflation.

---

## 6. Useful Viva SQL Queries

```sql
-- 1. Live revenue & capacity report from the SQL View
SELECT * FROM event_revenue_summary ORDER BY total_revenue DESC;

-- 2. Inspect seat inventory before & after booking/cancellation
SELECT t.tier_id, e.title, t.tier_name, t.total_seats, t.available_seats
FROM ticket_tiers t
JOIN events e ON e.event_id = t.event_id;

-- 3. Attendee roster with payment status for a specific event
SELECT b.booking_code, u.full_name, tt.tier_name, bi.quantity, p.payment_method, p.payment_status, b.status
FROM bookings b
JOIN users u ON u.user_id = b.user_id
JOIN booking_items bi ON bi.booking_id = b.booking_id
JOIN ticket_tiers tt ON tt.tier_id = bi.tier_id
JOIN payments p ON p.booking_id = b.booking_id
WHERE b.event_id = 1;
```

---

## 7. Running Tests & Checks

```bash
npm run check
npm test
```

---

## 8. GitHub Push & Deployment

### Push to GitHub
```bash
git remote add origin https://github.com/<your-username>/<your-repo>.git
git branch -M main
git push -u origin main
```

### Deploy Options
1. **Render (1-Click Blueprint via `render.yaml`)**
   - Push to GitHub, then in Render choose **New + &rarr; Blueprint** and select this repository.
   - Render automatically detects [`render.yaml`](./render.yaml), builds the [`Dockerfile`](./Dockerfile) (`node:24-alpine`), sets `JWT_SECRET`, and verifies health at `/api/health`.
   - *(Optional)* Attach a persistent disk mounted at `/app/data` or configure `DB_CLIENT=mysql` with a managed MySQL instance (`MYSQL_URL` + `MYSQL_SSL=true`).

2. **Docker / Docker Compose (App + MySQL 8.0)**
   ```bash
   # Full stack with MySQL 8.0 container
   docker compose up --build

   # Or standalone app container (SQLite)
   docker build -t eventpulse .
   docker run -p 3000:3000 -e JWT_SECRET="your-secret" -v eventpulse_data:/app/data eventpulse
   ```

3. **Node.js PaaS (Railway / Render Native / VPS)**
   - Ensure **Node.js >= 24.0.0** (configured in `package.json` `engines.node`).
   - Build Command: `npm ci`
   - Start Command: `npm start`
   - Environment Variables: `NODE_ENV=production`, `JWT_SECRET=<random-secret>`, `DB_CLIENT=sqlite` (or `mysql` with `MYSQL_URL`).
