// server/routes/entries.js
import { Router } from "express";
import { pool } from "../db.js";

const router = Router();

function makeDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const [Y, M, D] = dateStr.split("-").map(Number);
  const [h, m] = timeStr.split(":").map(Number);
  return new Date(Y, M - 1, D, h || 0, m || 0, 0, 0);
}
function computeHoursFrom(start, end) {
  const ms = end.getTime() - start.getTime();
  return Math.round((ms / 36e5) * 100) / 100; // 2dp
}
function sqlDate(d) {
  return d.toISOString().slice(0, 10);
}

// POST /api/log  -> create entry (supports hours OR clock_in/out) + pay_rate
router.post("/log", async (req, res) => {
  try {
    const { worked_date, hours, notes, clock_in, clock_out, pay_rate } =
      req.body || {};
    if (!worked_date)
      return res.status(400).json({ error: "worked_date is required" });

    let start = null,
      end = null,
      totalHours = null;
    if (clock_in && clock_out) {
      start = makeDateTime(worked_date, clock_in);
      end = makeDateTime(worked_date, clock_out);
      if (
        !start ||
        !end ||
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime())
      ) {
        return res
          .status(400)
          .json({ error: "Invalid clock_in/clock_out (use HH:MM)" });
      }
      if (end <= start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000); // overnight
      totalHours = computeHoursFrom(start, end);
      if (totalHours < 0)
        return res
          .status(400)
          .json({ error: "Computed hours negative—check times" });
    } else if (typeof hours === "number" && !Number.isNaN(hours)) {
      totalHours = hours;
    } else {
      return res
        .status(400)
        .json({
          error: "Provide either hours, or both clock_in and clock_out (HH:MM)",
        });
    }

    const envDefault = parseFloat(process.env.DEFAULT_PAY_RATE || "NaN");
    const rate =
      typeof pay_rate === "number" && !Number.isNaN(pay_rate) && pay_rate >= 0
        ? pay_rate
        : !Number.isNaN(envDefault)
        ? envDefault
        : 0;

    const { rows } = await pool.query(
      `INSERT INTO work_entries (worked_date, hours, notes, clock_in, clock_out, pay_rate)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id`,
      [worked_date, totalHours, notes || null, start || null, end || null, rate]
    );

    res.json({ ok: true, id: rows[0].id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// PUT /api/entries/:id  -> update entry
router.put("/entries/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id))
      return res.status(400).json({ error: "invalid id" });

    const { worked_date, hours, notes, clock_in, clock_out, pay_rate } =
      req.body || {};
    if (!worked_date)
      return res.status(400).json({ error: "worked_date is required" });

    let start = null,
      end = null,
      totalHours = null;
    if (clock_in && clock_out) {
      start = makeDateTime(worked_date, clock_in);
      end = makeDateTime(worked_date, clock_out);
      if (
        !start ||
        !end ||
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime())
      ) {
        return res
          .status(400)
          .json({ error: "Invalid clock_in/clock_out (use HH:MM)" });
      }
      if (end <= start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
      totalHours = computeHoursFrom(start, end);
      if (totalHours < 0)
        return res
          .status(400)
          .json({ error: "Computed hours negative—check times" });
    } else if (typeof hours === "number" && !Number.isNaN(hours)) {
      totalHours = hours;
    } else {
      return res
        .status(400)
        .json({
          error: "Provide either hours, or both clock_in and clock_out (HH:MM)",
        });
    }

    const rate =
      typeof pay_rate === "number" && !Number.isNaN(pay_rate) && pay_rate >= 0
        ? pay_rate
        : 0;

    const result = await pool.query(
      `UPDATE work_entries
         SET worked_date=$1, hours=$2, notes=$3, clock_in=$4, clock_out=$5, pay_rate=$6
       WHERE id=$7`,
      [
        worked_date,
        totalHours,
        notes || null,
        start || null,
        end || null,
        rate,
        id,
      ]
    );

    if (result.rowCount === 0)
      return res.status(404).json({ error: "not_found" });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// DELETE /api/entries/:id
router.delete("/entries/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id))
      return res.status(400).json({ error: "invalid id" });
    const result = await pool.query(`DELETE FROM work_entries WHERE id=$1`, [
      id,
    ]);
    if (result.rowCount === 0)
      return res.status(404).json({ error: "not_found" });
    res.json({ ok: true, deleted: result.rowCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// GET /api/entries  -> include paid status
router.get("/entries", async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit) || 50));
    const { rows } = await pool.query(
      `SELECT id, worked_date, hours, notes, clock_in, clock_out, pay_rate, is_paid, paid_at
       FROM work_entries
       ORDER BY worked_date DESC, id DESC
       LIMIT $1`,
      [limit]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// GET /api/totals  -> hours & money by day
router.get("/totals", async (req, res) => {
  try {
    const { from, to } = req.query;
    const params = [];
    const where = [];
    if (from) {
      params.push(from);
      where.push(`worked_date >= $${params.length}`);
    }
    if (to) {
      params.push(to);
      where.push(`worked_date <= $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT worked_date AS day,
              SUM(hours)            AS total_hours,
              SUM(hours*pay_rate)   AS total_money
       FROM work_entries
       ${whereSql}
       GROUP BY worked_date
       ORDER BY worked_date ASC`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// NEW: GET /api/receivable  -> how much money is owed (unpaid)
router.get("/receivable", async (_req, res) => {
  try {
    const totalQ = await pool.query(
      `SELECT COALESCE(SUM(hours*pay_rate),0) AS total
         FROM work_entries
        WHERE is_paid = false`
    );
    const byDayQ = await pool.query(
      `SELECT worked_date AS day, SUM(hours*pay_rate) AS total
         FROM work_entries
        WHERE is_paid = false
        GROUP BY worked_date
        ORDER BY worked_date ASC`
    );
    res.json({ total: totalQ.rows[0].total, by_day: byDayQ.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// NEW: POST /api/mark-paid  -> mark entries paid by date range
// body: { up_to?: 'YYYY-MM-DD', from?: 'YYYY-MM-DD', to?: 'YYYY-MM-DD', paid_at?: ISO }
router.post("/mark-paid", async (req, res) => {
  try {
    const { up_to, from, to, paid_at } = req.body || {};
    const params = [];
    const where = ["is_paid = false"];
    if (from) {
      params.push(from);
      where.push(`worked_date >= $${params.length}`);
    }
    if (to) {
      params.push(to);
      where.push(`worked_date <= $${params.length}`);
    }
    if (!from && !to && up_to) {
      params.push(up_to);
      where.push(`worked_date <= $${params.length}`);
    }
    if (where.length === 1)
      return res.status(400).json({ error: "Provide up_to or from/to" });

    const paidAt = paid_at ? new Date(paid_at) : new Date();
    const paidAtISO = paidAt.toISOString();

    const sql = `
      WITH updated AS (
        UPDATE work_entries
           SET is_paid = true,
               paid_at = $${params.length + 1}
         WHERE ${where.join(" AND ")}
         RETURNING hours*pay_rate AS amount
      )
      SELECT COUNT(*)::int AS count, COALESCE(SUM(amount),0) AS total FROM updated;
    `;
    const { rows } = await pool.query(sql, [...params, paidAtISO]);
    res.json({
      ok: true,
      updated_count: rows[0].count,
      updated_total: rows[0].total,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

// NEW: GET /api/pay-windows?last_paid_up_to=YYYY-MM-DD&weeks=4&count=4
router.get("/pay-windows", async (req, res) => {
  try {
    const last = req.query.last_paid_up_to;
    const weeks = Math.max(1, parseInt(req.query.weeks || "4"));
    const count = Math.max(1, Math.min(12, parseInt(req.query.count || "4")));
    if (!last)
      return res
        .status(400)
        .json({ error: "last_paid_up_to is required (YYYY-MM-DD)" });

    const start0 = new Date(last);
    if (Number.isNaN(start0.getTime()))
      return res.status(400).json({ error: "Invalid last_paid_up_to" });

    // First window starts the day AFTER last_paid_up_to
    let start = new Date(
      start0.getFullYear(),
      start0.getMonth(),
      start0.getDate() + 1
    );
    const windows = [];

    for (let i = 0; i < count; i++) {
      const end = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate() + weeks * 7 - 1
      ); // inclusive end
      // sum unpaid for this window
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(hours*pay_rate),0) AS total
           FROM work_entries
          WHERE is_paid = false
            AND worked_date >= $1
            AND worked_date <= $2`,
        [sqlDate(start), sqlDate(end)]
      );
      windows.push({
        start: sqlDate(start),
        end: sqlDate(end),
        unpaid_total: rows[0].total,
      });
      // next period starts the day after this end
      start = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
    }

    res.json({ weeks, windows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "server_error" });
  }
});

export default router;
