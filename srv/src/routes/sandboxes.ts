import { Context, Hono } from "hono";
import { upgradeWebSocket } from "@hono/node-server";
import { Sandbox } from "microsandbox";
import { streamSSE } from "hono/streaming";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { createError } from "evlog";
import { db } from "../../db/db.js";
import { sandboxes } from "../../db/schema.js";
import { generateSandboxName } from "../utils/generate-name.js";
import {
  validateName,
  validateImage,
  validateCommand,
  validateSandbox,
  ensureRunning,
} from "../middleware.js";
import {
  ALLOWED_IMAGES,
  DEFAULT_CPUS,
  DEFAULT_DISK,
  DEFAULT_GUEST_PORT,
  DEFAULT_MEMORY,
  DEFAULT_SHELLS,
  EXEC_TIMEOUT_MS,
  GATEWAY_EXECUTABLE_PATH,
  MAX_CONCURRENT,
  MAX_CPUS,
  MAX_DISK,
  MAX_EXPIRY_HOURS,
  MAX_MEMORY,
  MAX_SANDBOXES,
  PORTS_EXECUTABLE_PATH,
  PREFIX,
  TIMEOUT_MS,
} from "../constants.js";
import { releasePort, setPort } from "../sandbox/networking.js";
import type { Env } from "../env.js";
import { deletePortsForSandbox } from "../ports/ports.js";

export const sandboxesRoutes = new Hono<Env>();

let running = 0;

function parseResource(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return null;
  }
  return value;
}

sandboxesRoutes.post("/sandboxes", validateName, validateImage, async (c: Context<Env>) => {
  const { name, image, cpu, memory, disk, expiry } = await c.req.json();

  if (Number(expiry) > MAX_EXPIRY_HOURS) {
    return c.json({ error: `invalid expiry, max ${MAX_EXPIRY_HOURS} hours allowed` }, 400);
  }

  const expHours = new Date(Date.now() + Number(expiry) * 60 * 60 * 1000);
  const user = c.get("user");
  const log = c.get("log");

  const cpuCount = parseResource(cpu, DEFAULT_CPUS, 1, MAX_CPUS);
  const memoryMib = parseResource(memory, DEFAULT_MEMORY, 128, MAX_MEMORY);
  const diskMib = parseResource(disk, DEFAULT_DISK, 512, MAX_DISK);

  if (cpuCount === null || memoryMib === null || diskMib === null) {
    return c.json({ error: "invalid resources" }, 400);
  }

  const existing = await db.query.sandboxes.findMany({
    where: (sandboxes, { eq }) => eq(sandboxes.user, user.id),
    columns: { id: true },
  });

  if (existing.length >= MAX_SANDBOXES) {
    log.warn("sandbox limit reached");
    throw createError({
      message: "sandbox limit reached",
      code: "SANDBOX_LIMIT_REACHED",
      why: "you have too many sandboxes",
      fix: "try freeing up space by deleting sandboxes",
      status: 429,
    });
  }

  let sandbox: Sandbox | undefined;
  const generated = generateSandboxName();
  const res = await setPort(generated);

  const port = res["port"];
  const msbName = PREFIX + generated;

  try {
    sandbox = await Sandbox.builder(msbName)
      .image(image)
      // .imageWith((i) => i.disk(").fstype("ext4"))
      .cpus(cpuCount)
      .rootDisk(diskMib)
      .memory(memoryMib)
      .maxDuration(Number(expiry) * 60 * 60)
      .maxCpus(MAX_CPUS)
      .maxMemory(MAX_MEMORY)
      .port(port, DEFAULT_GUEST_PORT)
      .patch((p) =>
        p
          .mkdir("/opt/gb", { mode: 0o755 })
          .copyFile(PORTS_EXECUTABLE_PATH, "/usr/bin/ports", { mode: 0o755 })
          .copyFile(GATEWAY_EXECUTABLE_PATH, "/opt/gb/gateway", { mode: 0o755 }),
      )
      .script("start-gateway", `#!/bin/sh\n /opt/gb/gateway --port ${DEFAULT_GUEST_PORT} \n`)
      .script("scan-ports", `#!/bin/sh\n /usr/bin/ports\n`)
      .script("check-shell", `#!/bin/sh\n grep ^ID= /etc/os-release | cut -d= -f2 `)
      .label("owner", user.id)
      .create();
    const [record] = await db
      .insert(sandboxes)
      .values({
        name,
        user: user.id,
        msbName,
        hostPort: port,
        guestPort: DEFAULT_GUEST_PORT, // or generate a random port with randomPort()
        image,
        expiresAt: expHours,
        status: "running",
        memory: memoryMib,
        cpu: cpuCount,
      })
      .returning();
    const distro = (await sandbox.shell("check-shell")).stdout().trim();
    await db.update(sandboxes).set({ distro }).where(eq(sandboxes.id, record.id));
    await sandbox.execDetached("start-gateway");
    await sandbox.detach();
    return c.json({ sandbox: record }, 201);
  } catch (e) {
    log.error(e as Error);
    if (sandbox) await sandbox.destroy().catch(() => undefined);
    releasePort(port);
    return c.json({ error: "create failed" }, 500);
  }
});

// List
sandboxesRoutes.get("/sandboxes", async (c: Context<Env>) => {
  const user = c.get("user");
  const query = c.req.query("q")?.trim();
  const results = await db.query.sandboxes.findMany({
    where: (sandboxes, { and, eq, like }) =>
      query
        ? and(eq(sandboxes.user, user.id), like(sandboxes.name, `%${query}%`))
        : eq(sandboxes.user, user.id),
        orderBy: sandboxes.createdAt,
  });
  return c.json({ results });
});

// Get one
sandboxesRoutes.get("/sandboxes/:name", validateSandbox, async (c: Context<Env>) => {
  return c.json({ sandbox: c.get("sandbox") });
});

// starts
sandboxesRoutes.put("/sandboxes/:name/start", validateSandbox, async (c: Context<Env>) => {
  const record = c.get("sandbox");
  try {
    const handle = await Sandbox.get(record.msbName);
    if (record.status === "paused") {
      await handle.resume();
    } else {
      await handle.startDetached();
    }
    await db.update(sandboxes).set({ status: "running" }).where(eq(sandboxes.id, record.id));
    return c.json({ success: true });
  } catch {
    return c.json({ error: "no such sandbox" }, 404);
  }
});

// pause
sandboxesRoutes.put("/sandboxes/:name/pause", validateSandbox, async (c: Context<Env>) => {
  const record = c.get("sandbox");

  if (record.status === "paused") {
    return c.json({ success: true });
  }

  try {
    const handle = await Sandbox.get(record.msbName);
    await handle.pause();
    await db.update(sandboxes).set({ status: "paused" }).where(eq(sandboxes.id, record.id));
    return c.json({ success: true });
  } catch {
    return c.json({ error: "no such sandbox" }, 404);
  }
});

//stop
sandboxesRoutes.put("/sandboxes/:name/stop", validateSandbox, async (c: Context<Env>) => {
  const record = c.get("sandbox");
  try {
    const handle = await Sandbox.get(record.msbName);
    await handle.stop();
    await db.update(sandboxes).set({ status: "stopped" }).where(eq(sandboxes.id, record.id));
    return c.json({ success: true });
  } catch {
    return c.json({ error: "no such sandbox" }, 404);
  }
});

// list files for a sandbox
sandboxesRoutes.post(
  "/sandboxes/:name/files",
  validateSandbox,
  ensureRunning,
  async (c: Context<Env>) => {
    const record = c.get("sandbox");
    const path = c.req.query("path") || "/";

    try {
      const handle = await Sandbox.get(record.msbName);
      const sb = await handle.connect();
      const files = await sb.fs().list(path);
      return c.json({ files });
    } catch {
      return c.json({ error: "failed to list files" }, 500);
    }
  },
);

// Stop and delete
sandboxesRoutes.delete("/sandboxes/:name", validateSandbox, async (c: Context<Env>) => {
  const sandbox = c.get("sandbox");
  try {
    const handle = await Sandbox.get(sandbox.msbName);
    await handle.stop();
    await handle.destroy();
    await deletePortsForSandbox(sandbox.id)
    await db.delete(sandboxes).where(eq(sandboxes.id, sandbox.id));
    return c.json({ success: true });
  } catch {
    return c.json({ error: "no such sandbox" }, 404);
  }
});

sandboxesRoutes.post("/test", validateImage, validateCommand, async (c: Context<Env>) => {
  const { image, command } = await c.req.json();
  const log = c.get("log");
  if (!image || !ALLOWED_IMAGES.has(image)) {
    c.status(400);
    return c.text("This image isn't available");
  }

  if (running >= MAX_CONCURRENT) {
    c.status(429);
    return c.text("We're at full capacity right now. please try again later");
  }
  running++;
  const name = generateSandboxName();
  try {
    const sb = await Sandbox.builder(name).image(image).cpus(1).maxMemory(512).create();
    try {
      const out = await Promise.race([
        sb.shell(command),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout")), TIMEOUT_MS),
        ),
      ]);
      return c.text(out.stdout());
    } finally {
      await sb.destroy();
    }
  } catch (e) {
    log.error(e as Error);
    const isTimeout = e instanceof Error && e.message === "Timeout";
    return isTimeout
      ? c.json({ error: "Timeout" }, 504)
      : c.json({ error: "Internal Server Error" }, 500);
  } finally {
    running--;
  }
});

// Run a command in an existing sandbox
sandboxesRoutes.post("/sandboxes/:name/exec", validateCommand, async (c: Context<Env>) => {
  const name = c.req.param("name");
  if (!name) return c.json({ error: "sandbox not found" }, 404);
  const user = c.get("user");
  const { command } = await c.req.json();
  let sb;

  const sandbox = await db.query.sandboxes.findFirst({
    where: (sandboxes, { and, eq }) => and(eq(sandboxes.name, name), eq(sandboxes.user, user.id)),
  });

  if (!sandbox) {
    return c.json({ error: "sandbox not found" }, 404);
  }

  try {
    const handle = await Sandbox.get(sandbox.msbName);
    sb = await handle.connectOrStart();
  } catch {
    return c.json({ error: "no such sandbox" }, 400);
  }
  try {
    const out = await Promise.race([
      sb.shell(command),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), EXEC_TIMEOUT_MS)),
    ]);
    return c.json({ stdout: out.stdout() });
  } catch (err) {
    const timedOut = err instanceof Error && err.message === "timeout";
    return timedOut
      ? c.json({ error: "timed out image" }, 504)
      : c.json({ error: "exec failed" }, 500);
  }
});

sandboxesRoutes.get(
  "/sandboxes/:name/ws",
  validateSandbox,
  ensureRunning,
  upgradeWebSocket(async (c: Context<Env>) => {
    const sandbox = c.get("sandbox");
    const log = c.get("log");
    let sb: Sandbox;

    const handle = await Sandbox.get(sandbox.msbName);
    sb = await handle.connect();

    const shell = sandbox.distro?.trim() ?? "alpine";
    const process = await sb.execStreamWith(DEFAULT_SHELLS[shell] || "/bin/sh", (e) => {
      return e.args(["-i"]).tty(true).stdinPipe().env("TERM", "xterm-256color");
    });
    const stdin = await process.takeStdin();
    return {
      onOpen(_evt, ws) {
        void (async () => {
          const decoders = {
            stdout: new TextDecoder(),
            stderr: new TextDecoder(),
          };

          try {
            for await (const event of process) {
              if (event.kind === "stdout" || event.kind === "stderr") {
                const text = decoders[event.kind].decode(event.data, {
                  stream: true,
                });
                if (text) ws.send(text);
              } else if (event.kind == "exited") {
                for (const decoder of Object.values(decoders)) {
                  const tail = decoder.decode();
                  if (tail) ws.send(tail);
                }
                ws.send(JSON.stringify({ type: "exit", code: event.code }));
                break;
              }
            }
          } catch {
            ws.close(1011, "Shell process failed");
          }
        })();
      },
      async onMessage(evt) {
        try {
          if (typeof evt.data !== "string") return;
          const message = JSON.parse(evt.data);
          if (message.type === "input" && typeof message.data === "string") {
            await stdin?.write(message.data);
          } else if (
            message.type === "resize" &&
            Number.isInteger(message.rows) &&
            Number.isInteger(message.cols) &&
            message.rows > 0 &&
            message.cols > 0
          ) {
            await process.resize(message.rows, message.cols);
          }
        } catch (e) {
          log.error(e as Error);
        }
      },
      async onClose() {
        await process.kill().catch(() => undefined);
      },
    };
  }),
);

sandboxesRoutes.get("/sandboxes/:name/log-stream", validateSandbox, async (c: Context<Env>) => {
  const sandbox = c.get("sandbox");
  try {
    return streamSSE(c, async (stream) => {
      const handle = await Sandbox.get(sandbox.msbName);
      const logStream = await handle.logStream({ follow: true });
      for await (const s of logStream) {
        await stream.writeSSE({ id: randomUUID(), data: s.text().trimEnd(), event: "log-stream" });
      }
    });
  } catch {
    return c.json({ error: "no such sandbox" }, 400);
  }
});

sandboxesRoutes.get("/sandboxes/:name/live-metrics", validateSandbox, async (c: Context<Env>) => {
  const sandbox = c.get("sandbox");
  try {
    return streamSSE(c, async (stream) => {
      const handle = await Sandbox.get(sandbox.msbName);
      const sb = await handle.connectOrStart();
      for await (const s of await sb.metricsStream(1000)) {
        await stream.writeSSE({
          id: randomUUID(),
          data: JSON.stringify({
            timestamp: s.timestamp,
            cpu: s.cpuPercent,
            memory: s.memoryBytes,
            memoryFree: s.memoryAvailableBytes,
            diskReadBytes: s.diskReadBytes,
            diskWriteBytes: s.diskWriteBytes,
            networkRx: s.netRxBytes,
            networkTx: s.netTxBytes,
            uptime: s.uptimeMs,
          }),
          event: "metrics-stream",
        });
      }
    });
  } catch {
    return c.json({ error: "no such sandbox" }, 400);
  }
});
