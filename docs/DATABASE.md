# Database guide (for the DBMS course)

This project is a worked example of a small but realistic relational design: ten tables, foreign keys with delete rules, a many-to-many link table, enums, an audit trail and role-based access. The database is MariaDB 10.4 (XAMPP). Prisma creates the tables from `apps/api/prisma/schema.prisma`; `docs/schema.sql` is the same schema as plain SQL (dumped from the live database) and `docs/sample-data.sql` holds the seed rows.

## Entity relationship diagram

```mermaid
erDiagram
    projects ||--o{ blocks : "has"
    projects ||--o{ roads : "has"
    projects ||--o{ amenities : "has"
    blocks ||--o{ lots : "has"
    lots ||--o{ inquiries : "receives"
    lots ||--o{ lot_house_models : "fits"
    house_models ||--o{ lot_house_models : "fits"

    projects { int id PK  varchar name  text description  varchar site_model_url  datetime created_at }
    blocks { int id PK  int project_id FK  varchar name }
    roads { int id PK  int project_id FK  varchar name  double width_m  longtext points  double end_radius_m }
    amenities { int id PK  int project_id FK  varchar type  varchar name  longtext polygon }
    lots { int id PK  int block_id FK  varchar lot_number  double area_sqm  double price  enum status  longtext polygon  double elevation  text notes  datetime updated_at }
    house_models { int id PK  varchar name  text description  double floor_area_sqm  int bedrooms  int bathrooms  varchar glb_url  varchar thumbnail_url }
    lot_house_models { int lot_id PK_FK  int house_model_id PK_FK }
    inquiries { int id PK  int lot_id FK  enum type  varchar name  varchar email  varchar phone  text message  enum status  datetime created_at }
    users { int id PK  varchar email UK  varchar password_hash  enum role }
    audit_logs { int id PK  varchar user_email  varchar action  varchar entity  int entity_id  text detail  datetime created_at }
```

`users` and `audit_logs` are intentionally not linked by foreign key. The audit log stores the e-mail as text so history survives when a user is deleted.

## Relationships and delete rules

| Relationship | Type | Rule |
|---|---|---|
| projects to blocks | one to many | deleting a project deletes its blocks (`ON DELETE CASCADE`) |
| blocks to lots | one to many | deleting a block deletes its lots |
| lots to inquiries | one to many | deleting a lot deletes its inquiries |
| lots to house_models | many to many via `lot_house_models` | composite primary key `(lot_id, house_model_id)`, cascades from both sides |

## Data dictionary (main points)

- `lots.status` is an enum (`available`, `reserved`, `sold`). `inquiries.type` is `inquiry` or `reservation`; `inquiries.status` is `new`, `approved`, `rejected` or `handled`. `users.role` is `admin` or `staff`.
- `lots.polygon` stores the lot outline as JSON text, `[[x,z],...]` in meters. MariaDB 10.4 has no native JSON type (it is an alias for LONGTEXT), so the API parses it. Discuss: when would a separate `lot_points` table be better? (Querying or indexing individual points, spatial queries.)
- `users.password_hash` is a bcrypt hash. Passwords are never stored.
- Money is stored as `DOUBLE` for simplicity in this demo. In a real system use `DECIMAL(12,2)` to avoid floating point rounding.

## Normalization notes

- The design is in 3NF. Block names live in `blocks`, not repeated on every lot; project data lives in `projects`.
- The many-to-many between lots and house models needs the link table. Storing a list of model ids in a column would break 1NF.
- Deliberate denormalization: `lots.area_sqm` could be computed from `polygon`, but is stored so it can be filtered and sorted in SQL. The admin form can recalculate it from the drawn shape.

## Example queries

Run them in phpMyAdmin or `C:\xampp\mysql\bin\mysql.exe -u root lot_selector`.

```sql
-- 1. Lots per block with their average price
SELECT b.name AS block, COUNT(*) AS lots, ROUND(AVG(l.price)) AS avg_price
FROM blocks b JOIN lots l ON l.block_id = b.id
GROUP BY b.id, b.name;

-- 2. Status split per project, with the total value of each status
SELECT p.name AS project, l.status, COUNT(*) AS lots, SUM(l.price) AS total_value
FROM projects p
JOIN blocks b ON b.project_id = p.id
JOIN lots l ON l.block_id = b.id
GROUP BY p.id, p.name, l.status
ORDER BY p.name, l.status;

-- 3. Which house models fit lot A-05? (many-to-many join)
SELECT h.name, h.bedrooms, h.floor_area_sqm
FROM lots l
JOIN lot_house_models lh ON lh.lot_id = l.id
JOIN house_models h ON h.id = lh.house_model_id
WHERE l.lot_number = 'A-05';

-- 4. Available lots that fit a 3-bedroom house and cost under 8.5 million
SELECT DISTINCT l.lot_number, l.price
FROM lots l
JOIN lot_house_models lh ON lh.lot_id = l.id
JOIN house_models h ON h.id = lh.house_model_id
WHERE l.status = 'available' AND h.bedrooms >= 3 AND l.price < 8500000
ORDER BY l.price;

-- 5. Lots with no inquiries at all (LEFT JOIN + IS NULL anti-join)
SELECT l.lot_number
FROM lots l LEFT JOIN inquiries i ON i.lot_id = l.id
WHERE i.id IS NULL;

-- 6. Pending reservation requests, oldest first
SELECT i.created_at, l.lot_number, i.name, i.email
FROM inquiries i JOIN lots l ON l.id = i.lot_id
WHERE i.type = 'reservation' AND i.status = 'new'
ORDER BY i.created_at;

-- 7. Lots priced above the average of their own block (correlated subquery)
SELECT l.lot_number, l.price
FROM lots l
WHERE l.price > (SELECT AVG(price) FROM lots WHERE block_id = l.block_id);

-- 8. Who changed lot statuses, most recent first (audit trail)
SELECT created_at, user_email, detail
FROM audit_logs
WHERE entity = 'lot' AND action = 'status'
ORDER BY id DESC;
```

## Transactions and integrity in the code

- Approving a reservation (`PATCH /api/inquiries/:id` in `apps/api/src/routes/inquiries.ts`) updates the inquiry and then marks the lot reserved. Exercise: wrap both writes in a single `prisma.$transaction` so they cannot be half applied, and add a check so two buyers cannot reserve the same lot.
- Foreign keys and the composite key stop orphan rows. Try deleting a block in phpMyAdmin and watch the lots disappear.
- `users.email` is `UNIQUE`; creating a duplicate returns HTTP 409 from the API.

## Security topics shown in the code

- Authentication: bcrypt password hashes, JWT in an httpOnly cookie, login rate limit.
- Authorization: `staff` and `admin` roles checked in middleware (`requireAdmin`).
- Injection: all queries go through Prisma (parameterized). Compare with the raw `SELECT 1` health check.
- Auditing: every create, update and delete by staff is written to `audit_logs`.

## Suggested exercises for students

1. Add a `payments` table (lot, amount, paid_at) and a query for the outstanding balance per lot.
2. Add an index on `lots(status, price)` and compare `EXPLAIN` output before and after for query 4.
3. Convert `price` to `DECIMAL(12,2)` and update the Prisma schema.
4. Add soft delete (`deleted_at`) for lots instead of removing rows.
5. Write a view `v_lot_summary` joining projects, blocks and lots.
