CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  stage TEXT NOT NULL,
  date TEXT NOT NULL,
  salary TEXT NOT NULL,
  location TEXT NOT NULL,
  "workMode" TEXT NOT NULL,
  url TEXT NOT NULL,
  notes TEXT NOT NULL,
  "reminderDate" TEXT,
  checklist TEXT NOT NULL,
  contacts TEXT NOT NULL,
  history TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  "fullName" TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  title TEXT NOT NULL,
  bio TEXT NOT NULL,
  "resumeText" TEXT,
  "resumeFileName" TEXT,
  "resumeFile" TEXT,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gmail_auth (
  id TEXT PRIMARY KEY,
  "accessToken" TEXT NOT NULL,
  "refreshToken" TEXT,
  "expiresAt" BIGINT NOT NULL,
  scope TEXT,
  "tokenType" TEXT,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS codex_auth (
  id TEXT PRIMARY KEY,
  "accessToken" TEXT NOT NULL,
  "refreshToken" TEXT,
  "expiresAt" BIGINT NOT NULL,
  scope TEXT,
  "tokenType" TEXT,
  "chatgptAccountId" TEXT,
  "chatgptPlanType" TEXT,
  "lastRefreshAt" TEXT,
  "lastError" TEXT,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_processing_state (
  "messageId" TEXT PRIMARY KEY,
  "threadId" TEXT NOT NULL,
  "processedAt" TEXT NOT NULL,
  status TEXT NOT NULL,
  category TEXT,
  "decisionId" TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS email_decisions (
  id TEXT PRIMARY KEY,
  "messageId" TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  confidence REAL NOT NULL,
  action TEXT NOT NULL,
  company TEXT,
  role TEXT,
  "decisionJson" TEXT NOT NULL,
  "evidenceJson" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_queue (
  id TEXT PRIMARY KEY,
  "messageId" TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  action TEXT NOT NULL,
  "decisionJson" TEXT NOT NULL,
  "evidenceJson" TEXT NOT NULL,
  "proposedApplicationJson" TEXT,
  "matchedApplicationId" TEXT,
  "failureReason" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
