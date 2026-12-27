import { Router } from 'express';
import type { Database } from 'sqlite';
import type sqlite3 from 'sqlite3';
import {
  abortEmailAutomationScan,
  applyAutomationQueueItem,
  ClassifierConnectionError,
  createCodexConnectUrl,
  createGmailConnectUrl,
  getAutomationStatus,
  getCodexStatus,
  handleCodexOAuthCallback,
  handleGmailOAuthCallback,
  ignoreAutomationQueueItem,
  importCodexCliAuth,
  linkAutomationQueueItem,
  listAutomationQueue,
  runEmailAutomationScan,
  setAutomationPollingEnabled,
  setSetting,
  streamCodexResponse,
  testClassifierConnection,
} from '../automation/emailAutomationService.ts';

type SqliteDb = Database<sqlite3.Database, sqlite3.Statement>;

type AutomationRouterDeps = {
  getDb: () => SqliteDb;
  withWriteLock: <T>(fn: () => Promise<T>) => Promise<T>;
  oauthSuccessHtml: (provider: string) => string;
};

export function createAutomationRouter(deps: AutomationRouterDeps): Router {
  const router = Router();
  const { getDb, withWriteLock, oauthSuccessHtml } = deps;

  router.get('/gmail/connect', async (req, res) => {
    try {
      const authUrl = await createGmailConnectUrl(getDb());
      res.json({ authUrl });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error creating Gmail OAuth URL:', error);
      res.status(500).json({ error: message });
    }
  });

  router.get('/gmail/oauth/callback', async (req, res) => {
    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!code || !state) {
        return res.status(400).send('Missing Gmail OAuth code or state');
      }
      await handleGmailOAuthCallback(getDb(), code, state);
      res.send(oauthSuccessHtml('Gmail'));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error completing Gmail OAuth:', error);
      res.status(500).send(`Gmail connection failed: ${message}`);
    }
  });

  router.get('/codex/connect', async (req, res) => {
    try {
      const authUrl = await createCodexConnectUrl(getDb());
      res.json({ authUrl });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error creating Codex OAuth URL:', error);
      res.status(500).json({ error: message });
    }
  });

  async function completeCodexOAuth(
    req: import('express').Request,
    res: import('express').Response,
  ) {
    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!code || !state) {
        return res.status(400).send('Missing Codex OAuth code or state');
      }
      await handleCodexOAuthCallback(getDb(), code, state);
      res.send(oauthSuccessHtml('ChatGPT Plus'));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error completing Codex OAuth:', error);
      res.status(500).send(`Codex connection failed: ${message}`);
    }
  }

  router.get('/codex/oauth/callback', completeCodexOAuth);

  router.post('/codex/import-cli-auth', async (req, res) => {
    try {
      await importCodexCliAuth(getDb());
      res.json(await getCodexStatus(getDb()));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error importing Codex CLI auth:', message);
      res.status(500).json({ error: message });
    }
  });

  router.get('/codex/status', async (req, res) => {
    try {
      res.json(await getCodexStatus(getDb()));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error fetching Codex status:', error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/codex/responses', async (req, res) => {
    try {
      if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'input')) {
        return res.status(400).json({ error: 'Missing required field (input)' });
      }

      const upstream = await streamCodexResponse(getDb(), req.body);
      res.status(upstream.status);
      res.setHeader(
        'Content-Type',
        upstream.headers.get('content-type') || 'text/event-stream',
      );
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      if (!upstream.body) {
        return res.end();
      }

      const reader = upstream.body.getReader();
      let clientGone = false;
      res.on('close', () => {
        clientGone = true;
        void reader.cancel().catch(() => {});
      });
      while (true) {
        const { done, value } = await reader.read();
        if (done || clientGone) break;
        res.write(Buffer.from(value));
      }
      if (!clientGone) res.end();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error streaming Codex response:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      } else {
        res.end();
      }
    }
  });

  router.get('/automation/status', async (req, res) => {
    try {
      res.json(await getAutomationStatus(getDb()));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error fetching automation status:', error);
      res.status(500).json({ error: message });
    }
  });

  router.patch('/automation/settings', async (req, res) => {
    try {
      const {
        pollingEnabled,
        classifierProvider,
        classifierModel,
        nimApiKey,
        nimEndpointPath,
      } = req.body;

      if (pollingEnabled !== undefined) {
        if (typeof pollingEnabled !== 'boolean') {
          return res.status(400).json({ error: 'pollingEnabled must be a boolean' });
        }
        await setAutomationPollingEnabled(getDb(), pollingEnabled);
      }

      if (classifierProvider !== undefined) {
        if (classifierProvider !== 'nim' && classifierProvider !== 'codex') {
          return res
            .status(400)
            .json({ error: 'classifierProvider must be "nim" or "codex"' });
        }
        await setSetting(getDb(), 'classifier_provider', classifierProvider);
      }

      if (classifierModel !== undefined) {
        if (typeof classifierModel !== 'string') {
          return res.status(400).json({ error: 'classifierModel must be a string' });
        }
        await setSetting(getDb(), 'classifier_model', classifierModel);
      }

      if (nimApiKey !== undefined) {
        if (typeof nimApiKey !== 'string') {
          return res.status(400).json({ error: 'nimApiKey must be a string' });
        }
        await setSetting(getDb(), 'nim_api_key', nimApiKey);
      }

      if (nimEndpointPath !== undefined) {
        if (typeof nimEndpointPath !== 'string') {
          return res.status(400).json({ error: 'nimEndpointPath must be a string' });
        }
        await setSetting(getDb(), 'nim_endpoint_path', nimEndpointPath);
      }

      if (
        classifierProvider !== undefined ||
        classifierModel !== undefined ||
        nimApiKey !== undefined ||
        nimEndpointPath !== undefined
      ) {
        await setSetting(getDb(), 'last_scan_error', '');
      }

      res.json(await getAutomationStatus(getDb()));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error updating automation settings:', error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/automation/test-classifier', async (req, res) => {
    try {
      const { classifierProvider, classifierModel, nimApiKey, nimEndpointPath } =
        req.body || {};

      if (classifierProvider !== 'nim' && classifierProvider !== 'codex') {
        return res
          .status(400)
          .json({ error: 'classifierProvider must be "nim" or "codex"' });
      }
      if (typeof classifierModel !== 'string' || !classifierModel.trim()) {
        return res
          .status(400)
          .json({ error: 'classifierModel must be a non-empty string' });
      }

      res.json(
        await testClassifierConnection(getDb(), {
          provider: classifierProvider,
          model: classifierModel,
          nimApiKey,
          nimEndpointPath,
        }),
      );
    } catch (error: unknown) {
      console.error('Error testing classifier connection:', error);
      if (error instanceof ClassifierConnectionError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/automation/scan', async (req, res) => {
    try {
      const result = await runEmailAutomationScan(getDb());
      res.json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error running automation scan:', error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/automation/abort-scan', async (req, res) => {
    try {
      abortEmailAutomationScan();
      res.json({ status: 'aborting' });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error aborting scan:', error);
      res.status(500).json({ error: message });
    }
  });

  router.get('/automation/queue', async (req, res) => {
    try {
      res.json(await listAutomationQueue(getDb()));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error fetching automation queue:', error);
      res.status(500).json({ error: message });
    }
  });

  router.post('/automation/queue/:id/apply', async (req, res) => {
    try {
      await withWriteLock(() => applyAutomationQueueItem(getDb(), req.params.id));
      res.json({ status: 'applied' });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error applying automation queue item:', error);
      res.status(400).json({ error: message });
    }
  });

  router.post('/automation/queue/:id/ignore', async (req, res) => {
    try {
      await withWriteLock(() => ignoreAutomationQueueItem(getDb(), req.params.id));
      res.json({ status: 'ignored' });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error ignoring automation queue item:', error);
      res.status(400).json({ error: message });
    }
  });

  router.post('/automation/queue/:id/link', async (req, res) => {
    try {
      const applicationId =
        typeof req.body?.applicationId === 'string' ? req.body.applicationId : '';
      if (!applicationId) {
        return res.status(400).json({ error: 'Missing required field (applicationId)' });
      }
      await withWriteLock(() =>
        linkAutomationQueueItem(getDb(), req.params.id, applicationId),
      );
      res.json({ status: 'applied' });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error linking automation queue item:', error);
      res.status(400).json({ error: message });
    }
  });

  return router;
}

export function registerCodexAuthCallback(
  app: import('express').Express,
  deps: Pick<AutomationRouterDeps, 'getDb' | 'oauthSuccessHtml'>,
) {
  const { getDb, oauthSuccessHtml } = deps;

  app.get('/auth/callback', async (req, res) => {
    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!code || !state) {
        return res.status(400).send('Missing Codex OAuth code or state');
      }
      await handleCodexOAuthCallback(getDb(), code, state);
      res.send(oauthSuccessHtml('ChatGPT Plus'));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Error completing Codex OAuth:', error);
      res.status(500).send(`Codex connection failed: ${message}`);
    }
  });
}