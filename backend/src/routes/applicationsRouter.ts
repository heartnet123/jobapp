import { Router } from 'express';
import type { Database } from 'sqlite';
import type sqlite3 from 'sqlite3';
import type { ApplicationExport, JobApplication } from '@jobapp/shared';
import { formatApplicationsCsv } from '../domain/applicationExportCsv.ts';
import { mapApplicationRow } from '../domain/mapApplicationRow.ts';
import {
  mergeUpdateHistory,
  withCreationHistoryIfMissing,
} from '../domain/prepareApplicationPersistence.ts';
import {
  APPLICATION_REQUIRED_FIELDS,
  invalidApplicationEnumFields,
  isValidChecklistItem,
  isValidContactItem,
  isValidHistoryItem,
  missingRequiredStringFields,
  oversizedApplicationStringFields,
  validateApplicationBody,
} from '../domain/validateApplication.ts';

type SqliteDb = Database<sqlite3.Database, sqlite3.Statement>;

type ApplicationsRouterDeps = {
  getDb: () => SqliteDb;
  withWriteLock: <T>(fn: () => Promise<T>) => Promise<T>;
};

async function persistApplication(db: SqliteDb, app: JobApplication): Promise<void> {
  await db.run(
    `INSERT INTO applications (
      id, company, role, stage, date, salary, location, workMode, url, notes, reminderDate, checklist, contacts, history
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      app.id,
      app.company,
      app.role,
      app.stage,
      app.date,
      app.salary,
      app.location,
      app.workMode,
      app.url,
      app.notes,
      app.reminderDate || null,
      JSON.stringify(app.checklist || []),
      JSON.stringify(app.contacts || []),
      JSON.stringify(app.history || []),
    ],
  );
}

async function updateApplicationRow(db: SqliteDb, id: string, app: JobApplication): Promise<void> {
  await db.run(
    `UPDATE applications SET
      company = ?,
      role = ?,
      stage = ?,
      date = ?,
      salary = ?,
      location = ?,
      workMode = ?,
      url = ?,
      notes = ?,
      reminderDate = ?,
      checklist = ?,
      contacts = ?,
      history = ?
    WHERE id = ?`,
    [
      app.company,
      app.role,
      app.stage,
      app.date,
      app.salary,
      app.location,
      app.workMode,
      app.url,
      app.notes,
      app.reminderDate || null,
      JSON.stringify(app.checklist || []),
      JSON.stringify(app.contacts || []),
      JSON.stringify(app.history || []),
      id,
    ],
  );
}

export function createApplicationsRouter({ getDb, withWriteLock }: ApplicationsRouterDeps): Router {
  const router = Router();

  router.get('/applications', async (_req, res) => {
    try {
      const db = getDb();
      const rows = await db.all('SELECT * FROM applications');
      res.json(rows.map((row) => mapApplicationRow(row as Record<string, unknown>)));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error fetching applications:', error);
      res.status(500).json({ error: message });
    }
  });

  router.get('/export', async (req, res) => {
    try {
      const db = getDb();
      const format = req.query.format === 'csv' ? 'csv' : 'json';
      const rows = await db.all('SELECT * FROM applications');
      const applications = rows.map((row) => mapApplicationRow(row as Record<string, unknown>));

      const dateStr = new Date().toISOString().slice(0, 10);
      if (format === 'csv') {
        const csv = formatApplicationsCsv(applications);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="jobapp-export-${dateStr}.csv"`,
        );
        return res.send(csv);
      }

      const payload: ApplicationExport = {
        version: 1,
        exportedAt: new Date().toISOString(),
        count: applications.length,
        applications,
      };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="jobapp-export-${dateStr}.json"`,
      );
      return res.json(payload);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error exporting data:', error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/import', async (req, res) => {
    try {
      const body = req.body;
      const rawApps = Array.isArray(body?.applications) ? body.applications : null;
      const conflictPolicy: 'skip' | 'overwrite' =
        body?.conflictPolicy === 'overwrite' ? 'overwrite' : 'skip';

      if (!rawApps || rawApps.length === 0) {
        return res.status(400).json({ error: 'Missing applications array in export envelope' });
      }

      for (let i = 0; i < rawApps.length; i++) {
        const item = rawApps[i] as Record<string, unknown>;
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return res.status(400).json({
            error: `Record [${i}] must be an object`,
          });
        }
        const missing = missingRequiredStringFields(item, APPLICATION_REQUIRED_FIELDS);
        if (missing.length > 0) {
          return res.status(400).json({
            error: `Record [${i}] (${item.id || 'unknown'}) missing required fields: ${missing.join(', ')}`,
          });
        }
        const invalid = invalidApplicationEnumFields(item);
        if (invalid.length > 0) {
          return res.status(400).json({
            error: `Record [${i}] (${item.id}) has invalid enum values: ${invalid.join(', ')}`,
          });
        }
        const oversized = oversizedApplicationStringFields(item);
        if (oversized.length > 0) {
          return res.status(400).json({
            error: `Record [${i}] (${item.id}) has oversized fields: ${oversized.join(', ')}`,
          });
        }
        if (item.checklist !== undefined) {
          if (!Array.isArray(item.checklist)) {
            return res
              .status(400)
              .json({ error: `Record [${i}] (${item.id}) checklist must be an array` });
          }
          for (let j = 0; j < item.checklist.length; j++) {
            if (!isValidChecklistItem(item.checklist[j])) {
              return res.status(400).json({
                error: `Record [${i}] (${item.id}) checklist item [${j}] is invalid`,
              });
            }
          }
        }
        if (item.contacts !== undefined) {
          if (!Array.isArray(item.contacts)) {
            return res
              .status(400)
              .json({ error: `Record [${i}] (${item.id}) contacts must be an array` });
          }
          for (let j = 0; j < item.contacts.length; j++) {
            if (!isValidContactItem(item.contacts[j])) {
              return res.status(400).json({
                error: `Record [${i}] (${item.id}) contact item [${j}] is invalid`,
              });
            }
          }
        }
        if (item.history !== undefined) {
          if (!Array.isArray(item.history)) {
            return res
              .status(400)
              .json({ error: `Record [${i}] (${item.id}) history must be an array` });
          }
          for (let j = 0; j < item.history.length; j++) {
            if (!isValidHistoryItem(item.history[j])) {
              return res.status(400).json({
                error: `Record [${i}] (${item.id}) history item [${j}] is invalid`,
              });
            }
          }
        }
      }

      const db = getDb();
      const result = await withWriteLock(async () => {
        let inserted = 0;
        let updated = 0;
        let skipped = 0;

        await db.run('BEGIN TRANSACTION');
        try {
          for (const raw of rawApps) {
            const app = raw as JobApplication;
            const appValues = [
              app.company,
              app.role,
              app.stage,
              app.date,
              app.salary,
              app.location,
              app.workMode,
              app.url,
              app.notes,
              app.reminderDate || null,
              JSON.stringify(app.checklist || []),
              JSON.stringify(app.contacts || []),
              JSON.stringify(app.history || []),
            ];

            if (conflictPolicy === 'skip') {
              const insertRes = await db.run(
                `INSERT INTO applications (
                company, role, stage, date, salary, location, workMode, url, notes, reminderDate, checklist, contacts, history, id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO NOTHING`,
                [...appValues, app.id],
              );
              if ((insertRes.changes ?? 0) > 0) {
                inserted++;
              } else {
                skipped++;
              }
            } else {
              const updateRes = await db.run(
                `UPDATE applications SET
                company = ?, role = ?, stage = ?, date = ?, salary = ?, location = ?, workMode = ?, url = ?, notes = ?, reminderDate = ?, checklist = ?, contacts = ?, history = ?
               WHERE id = ?`,
                [...appValues, app.id],
              );
              if ((updateRes.changes ?? 0) > 0) {
                updated++;
              } else {
                await db.run(
                  `INSERT INTO applications (
                  company, role, stage, date, salary, location, workMode, url, notes, reminderDate, checklist, contacts, history, id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [...appValues, app.id],
                );
                inserted++;
              }
            }
          }
          await db.run('COMMIT');
        } catch (txErr) {
          await db.run('ROLLBACK');
          throw txErr;
        }

        return {
          total: rawApps.length,
          inserted,
          updated,
          skipped,
        };
      });

      res.json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error importing data:', error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/applications', async (req, res) => {
    try {
      const validated = validateApplicationBody(req.body);
      if (!validated.ok) {
        return res.status(validated.status).json(validated.body);
      }

      const appData = withCreationHistoryIfMissing(req.body as JobApplication);
      const db = getDb();

      await withWriteLock(() => persistApplication(db, appData));

      res.status(201).json(appData);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error creating application:', error);
      res.status(500).json({ error: message });
    }
  });

  router.put('/applications/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const validated = validateApplicationBody(req.body);
      if (!validated.ok) {
        return res.status(validated.status).json(validated.body);
      }

      const db = getDb();
      const existingRow = await db.get('SELECT * FROM applications WHERE id = ?', [id]);
      if (!existingRow) {
        return res.status(404).json({ error: `Application with ID ${id} not found` });
      }

      const oldApp = mapApplicationRow(existingRow as Record<string, unknown>);
      const incoming = req.body as JobApplication;
      const appData = mergeUpdateHistory(oldApp, incoming);

      await withWriteLock(() => updateApplicationRow(db, id, appData));

      res.json(appData);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error updating application:', error);
      res.status(500).json({ error: message });
    }
  });

  router.delete('/applications/:id', async (req, res) => {
    try {
      const { id } = req.params;

      const db = getDb();
      const existing = await db.get('SELECT id FROM applications WHERE id = ?', [id]);
      if (!existing) {
        return res.status(404).json({ error: `Application with ID ${id} not found` });
      }

      await withWriteLock(() => db.run('DELETE FROM applications WHERE id = ?', [id]));
      res.json({ message: `Successfully deleted application ${id}` });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error deleting application:', error);
      res.status(500).json({ error: message });
    }
  });

  return router;
}