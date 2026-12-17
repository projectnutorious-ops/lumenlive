import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const baseDatabaseUrl = process.env.DATABASE_URL;
if (
  !baseDatabaseUrl &&
  process.env.CI === "true" &&
  process.env.REQUIRE_MYSQL_INTEGRATION === "true"
) {
  throw new Error(
    "DATABASE_URL is required for reconciliation integration tests in CI"
  );
}
const describeIntegration = baseDatabaseUrl ? describe : describe.skip;

type RoomState = {
  roomName: string;
  broadcastStatus: string;
  broadcastEndedAt: Date | null;
  sessionStatus: string;
  sessionEndedAt: Date | null;
};

type EventRow = RowDataPacket & {
  type: string;
  beforeStatus: string | null;
  afterStatus: string;
  metadata: string | null;
};

type ProcessRow = RowDataPacket & {
  Id: number;
  db: string | null;
  Command: string;
  Info: string | null;
};

let admin: Connection;
let testDb: Connection;
let testDatabaseName: string;
let testDatabaseUrl: string;
let reconcileLiveKitRoomFinished: typeof import("./db").reconcileLiveKitRoomFinished;

function quoteIdentifier(identifier: string) {
  return `\`${identifier.replaceAll("`", "``")}\``;
}

function databaseNameFromUrl(url: string) {
  const parsed = new URL(url);
  const configuredName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!configuredName)
    throw new Error("DATABASE_URL must include a database name");
  return configuredName;
}

async function query<T extends RowDataPacket[] = RowDataPacket[]>(
  sql: string,
  values?: unknown[]
) {
  const [rows] = await testDb.query<T>(sql, values);
  return rows;
}

async function migrate() {
  const migrationDir = path.resolve("drizzle");
  const files = (await fs.readdir(migrationDir))
    .filter(file => file.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sql = await fs.readFile(path.join(migrationDir, file), "utf8");
    for (const statement of sql.split(/--> statement-breakpoint/g)) {
      const trimmed = statement.trim();
      if (trimmed) await testDb.query(trimmed);
    }
  }
}

async function resetData() {
  await testDb.query("DELETE FROM liveSessionEvents");
  await testDb.query("DELETE FROM liveBroadcasts");
  await testDb.query("DELETE FROM liveSessions");
}

async function seedRoom(input: {
  roomName: string;
  sessionStatus?:
    | "created"
    | "preparing"
    | "ready"
    | "live"
    | "ending"
    | "ended"
    | "failed";
  broadcastStatus?: "provisioning" | "ready" | "live" | "ended" | "failed";
  sessionEndedAt?: Date | null;
  broadcastEndedAt?: Date | null;
}) {
  const sessionStatus = input.sessionStatus ?? "live";
  const broadcastStatus = input.broadcastStatus ?? "live";
  const [sessionResult] = await testDb.execute<mysql.ResultSetHeader>(
    "INSERT INTO liveSessions (creatorId, sessionKey, title, category, status, endedAt) VALUES (?, ?, ?, ?, ?, ?)",
    [
      101,
      `integration-${randomUUID()}`,
      "Integration room",
      "test",
      sessionStatus,
      input.sessionEndedAt ?? null,
    ]
  );
  await testDb.execute(
    "INSERT INTO liveBroadcasts (sessionId, provider, roomName, providerRoomId, status, endedAt) VALUES (?, 'livekit', ?, ?, ?, ?)",
    [
      sessionResult.insertId,
      input.roomName,
      `provider-${randomUUID()}`,
      broadcastStatus,
      input.broadcastEndedAt ?? null,
    ]
  );
  return sessionResult.insertId;
}

async function roomState(roomName: string) {
  const rows = await query<RoomState[] & RowDataPacket[]>(
    `SELECT b.roomName, b.status AS broadcastStatus, b.endedAt AS broadcastEndedAt,
            s.status AS sessionStatus, s.endedAt AS sessionEndedAt
       FROM liveBroadcasts b
       JOIN liveSessions s ON s.id = b.sessionId
      WHERE b.roomName = ?`,
    [roomName]
  );
  return rows[0] as RoomState | undefined;
}

async function reconciliationEvents(roomName: string) {
  const rows = await query<EventRow[] & RowDataPacket[]>(
    `SELECT e.type, e.beforeStatus, e.afterStatus, e.metadata
       FROM liveSessionEvents e
       JOIN liveBroadcasts b ON b.id = e.broadcastId
      WHERE b.roomName = ?
      ORDER BY e.id`,
    [roomName]
  );
  return rows;
}

async function waitForQuery(queryFragment: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const [rows] = await admin.query<ProcessRow[]>("SHOW PROCESSLIST");
    const match = rows.find(
      row =>
        row.db === testDatabaseName &&
        (row.Info?.toLowerCase().includes(queryFragment.toLowerCase()) ||
          row.Info?.toLowerCase().includes("sleep(5)"))
    );
    if (match) return match.Id;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for query containing ${queryFragment}`);
}

async function assertConnectionDropRollsBack(input: {
  roomName: string;
  triggerName: string;
  tableName: "liveSessions" | "liveBroadcasts";
  queryFragment: string;
}) {
  await seedRoom({ roomName: input.roomName });
  await testDb.query(`
    CREATE TRIGGER ${quoteIdentifier(input.triggerName)}
    BEFORE UPDATE ON ${quoteIdentifier(input.tableName)}
    FOR EACH ROW
    BEGIN
      IF NEW.status = 'ended' AND OLD.status <> 'ended' THEN
        DO SLEEP(5);
      END IF;
    END
  `);

  const reconciliation = reconcileLiveKitRoomFinished(input.roomName);
  const reconciliationOutcome = reconciliation.then(
    value => ({ ok: true as const, value }),
    error => ({ ok: false as const, error })
  );
  try {
    const connectionId = await waitForQuery(input.queryFragment);
    await admin.query(`KILL CONNECTION ${connectionId}`);
    const outcome = await reconciliationOutcome;
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error("Expected the killed connection to reject");
    expect(outcome.error).toBeInstanceOf(Error);
  } finally {
    await testDb?.end().catch(() => undefined);
    testDb = await mysql.createConnection(testDatabaseUrl);
    await testDb.query(
      `DROP TRIGGER IF EXISTS ${quoteIdentifier(input.triggerName)}`
    );
  }

  expect(await roomState(input.roomName)).toMatchObject({
    broadcastStatus: "live",
    sessionStatus: "live",
    broadcastEndedAt: null,
    sessionEndedAt: null,
  });
  expect(
    await query("SELECT COUNT(*) AS count FROM liveSessionEvents")
  ).toMatchObject([{ count: 0 }]);
}

describeIntegration("reconcileLiveKitRoomFinished database integration", () => {
  beforeAll(async () => {
    const base = new URL(baseDatabaseUrl!);
    const configuredName = databaseNameFromUrl(baseDatabaseUrl!);
    testDatabaseName = `${configuredName}_test_${process.pid}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    base.pathname = "/";
    base.search = "";
    base.hash = "";
    admin = await mysql.createConnection(base.toString());
    await admin.query(`CREATE DATABASE ${quoteIdentifier(testDatabaseName)}`);

    const testUrl = new URL(base.toString());
    testUrl.pathname = `/${testDatabaseName}`;
    testDatabaseUrl = testUrl.toString();
    testDb = await mysql.createConnection(testDatabaseUrl);
    await migrate();

    process.env.DATABASE_URL = testDatabaseUrl;
    ({ reconcileLiveKitRoomFinished } = await import("./db"));
  });

  beforeEach(async () => {
    await resetData();
  });

  afterAll(async () => {
    await testDb?.end();
    await admin?.query(
      `DROP DATABASE IF EXISTS ${quoteIdentifier(testDatabaseName)}`
    );
    await admin?.end();
  });

  it("ends the matching session and broadcast and records one reconciliation event", async () => {
    const roomName = "integration-matching-room";
    await seedRoom({ roomName });

    await expect(reconcileLiveKitRoomFinished(roomName)).resolves.toEqual({
      matched: true,
      alreadyEnded: false,
    });

    const state = await roomState(roomName);
    expect(state?.broadcastStatus).toBe("ended");
    expect(state?.sessionStatus).toBe("ended");
    expect(state?.broadcastEndedAt).not.toBeNull();
    expect(state?.sessionEndedAt).not.toBeNull();
    await expect(reconciliationEvents(roomName)).resolves.toMatchObject([
      { type: "broadcast_ended", beforeStatus: "live", afterStatus: "ended" },
    ]);
  });

  it("treats sequential duplicate delivery as a no-op after the first delivery", async () => {
    const roomName = "integration-sequential-duplicate";
    await seedRoom({ roomName });

    await expect(reconcileLiveKitRoomFinished(roomName)).resolves.toEqual({
      matched: true,
      alreadyEnded: false,
    });
    const firstState = await roomState(roomName);
    const firstEvents = await reconciliationEvents(roomName);

    await expect(reconcileLiveKitRoomFinished(roomName)).resolves.toEqual({
      matched: true,
      alreadyEnded: true,
    });
    const secondState = await roomState(roomName);
    const secondEvents = await reconciliationEvents(roomName);

    expect(secondState).toEqual(firstState);
    expect(secondEvents).toEqual(firstEvents);
    expect(secondEvents).toHaveLength(1);
  });

  it("serializes concurrent duplicate delivery so only one transaction emits an event", async () => {
    const roomName = "integration-concurrent-duplicate";
    await seedRoom({ roomName });

    const results = await Promise.all([
      reconcileLiveKitRoomFinished(roomName),
      reconcileLiveKitRoomFinished(roomName),
    ]);

    expect(results).toEqual(
      expect.arrayContaining([
        { matched: true, alreadyEnded: false },
        { matched: true, alreadyEnded: true },
      ])
    );
    expect(await reconciliationEvents(roomName)).toHaveLength(1);
    const state = await roomState(roomName);
    expect(state?.broadcastStatus).toBe("ended");
    expect(state?.sessionStatus).toBe("ended");
  });

  it("returns an unmatched result without mutating any rows for an unknown room", async () => {
    const roomName = "integration-known-room";
    await seedRoom({ roomName });

    await expect(
      reconcileLiveKitRoomFinished("integration-unknown-room")
    ).resolves.toEqual({
      matched: false,
    });
    expect(await roomState(roomName)).toMatchObject({
      broadcastStatus: "live",
      sessionStatus: "live",
      broadcastEndedAt: null,
      sessionEndedAt: null,
    });
    expect(
      await query("SELECT COUNT(*) AS count FROM liveSessionEvents")
    ).toMatchObject([{ count: 0 }]);
  });

  it.each([
    {
      name: "already-ended broadcast",
      sessionStatus: "live" as const,
      broadcastStatus: "ended" as const,
      sessionEndedAt: null,
      broadcastEndedAt: new Date("2026-01-02T03:04:05.000Z"),
    },
    {
      name: "already-ended session",
      sessionStatus: "ended" as const,
      broadcastStatus: "live" as const,
      sessionEndedAt: new Date("2026-01-02T03:04:05.000Z"),
      broadcastEndedAt: null,
    },
  ])("repairs partial state: $name", async input => {
    const roomName = `integration-partial-${input.name.replaceAll(" ", "-")}`;
    await seedRoom({ roomName, ...input });

    await expect(reconcileLiveKitRoomFinished(roomName)).resolves.toEqual({
      matched: true,
      alreadyEnded: false,
    });

    const state = await roomState(roomName);
    expect(state?.broadcastStatus).toBe("ended");
    expect(state?.sessionStatus).toBe("ended");
    expect(state?.broadcastEndedAt).not.toBeNull();
    expect(state?.sessionEndedAt).not.toBeNull();
    if (input.broadcastEndedAt)
      expect(state?.broadcastEndedAt?.toISOString()).toBe(
        input.broadcastEndedAt.toISOString()
      );
    if (input.sessionEndedAt)
      expect(state?.sessionEndedAt?.toISOString()).toBe(
        input.sessionEndedAt.toISOString()
      );
    expect(await reconciliationEvents(roomName)).toHaveLength(1);
  });

  it("rolls back both status updates and the event when event persistence fails", async () => {
    const roomName = "integration-rollback-room";
    await seedRoom({ roomName });
    await testDb.query(`
      CREATE TRIGGER ${quoteIdentifier(`fail_reconciliation_${process.pid}`)}
      BEFORE INSERT ON liveSessionEvents
      FOR EACH ROW
      BEGIN
        IF NEW.type = 'broadcast_ended' THEN
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced reconciliation failure';
        END IF;
      END
    `);

    try {
      await expect(reconcileLiveKitRoomFinished(roomName)).rejects.toThrow();
    } finally {
      await testDb.query(
        `DROP TRIGGER IF EXISTS ${quoteIdentifier(`fail_reconciliation_${process.pid}`)}`
      );
    }

    expect(await roomState(roomName)).toMatchObject({
      broadcastStatus: "live",
      sessionStatus: "live",
      broadcastEndedAt: null,
      sessionEndedAt: null,
    });
    expect(
      await query("SELECT COUNT(*) AS count FROM liveSessionEvents")
    ).toMatchObject([{ count: 0 }]);
  });

  it("surfaces a connection drop during the session update and rolls back the transaction", async () => {
    await assertConnectionDropRollsBack({
      roomName: "integration-connection-drop-session",
      triggerName: `drop_session_${process.pid}`,
      tableName: "liveSessions",
      queryFragment: "liveSessions",
    });
  }, 30_000);

  it("surfaces a connection drop during the broadcast update and rolls back the transaction", async () => {
    await assertConnectionDropRollsBack({
      roomName: "integration-connection-drop-broadcast",
      triggerName: `drop_broadcast_${process.pid}`,
      tableName: "liveBroadcasts",
      queryFragment: "liveBroadcasts",
    });
  }, 30_000);
});
