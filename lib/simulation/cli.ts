import { rmSync } from "node:fs";
import { runFullLogisticsSimulation } from "./engine";

async function main() {
  const sandboxPath =
    process.env.LOGISTICS_LOCAL_STORE_PATH || "/tmp/logistics-simulation-sandbox.json";
  console.log(`\nLogisOps Simulated Logistics Environment`);
  console.log(`Sandbox store: ${sandboxPath}\n`);

  const report = await runFullLogisticsSimulation({
    actorEmail: "cli-simulator@logisops.local",
  });

  for (const suite of report.suites) {
    console.log(
      `[${suite.failed === 0 ? "PASS" : "FAIL"}] ${suite.label} (${suite.passed}/${suite.checks.length} · ${suite.durationMs}ms)`,
    );
    for (const check of suite.checks) {
      const icon = check.passed ? "  ✓" : "  ✗";
      console.log(`${icon} ${check.title} (${check.durationMs}ms)`);
      console.log(`      ${check.summary}`);
    }
    console.log("");
  }

  console.log(
    `Summary: ${report.passedChecks}/${report.totalChecks} checks passed in ${report.totalDurationMs}ms (run ${report.runId})`,
  );

  if (sandboxPath.includes("logistics-simulation-sandbox")) {
    try {
      rmSync(sandboxPath, { force: true });
    } catch {
      // ignore
    }
  }

  if (report.failedChecks > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Simulation runner failed:", err);
  process.exit(1);
});
