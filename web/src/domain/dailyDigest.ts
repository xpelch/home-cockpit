import type { RadarSnapshot, Snapshot, TelemetrySnapshot } from "./types";

export interface DailyDigestInput {
  readonly snapshot: Snapshot;
  readonly radar: RadarSnapshot | null;
  readonly telemetry: TelemetrySnapshot | null;
  readonly nowIso: string;
}

export interface DailyDigestDocument {
  readonly filename: string;
  readonly markdown: string;
}

export function buildDailyDigest({
  snapshot,
  radar,
  telemetry,
  nowIso,
}: DailyDigestInput): DailyDigestDocument {
  const datePart = nowIso.slice(0, 10) || "today";
  const workspaceSessions = (radar?.sessions ?? []).filter(
    (session) => session.belongsToWorkspace,
  );
  const activeOrWarmCount = workspaceSessions.filter(
    (session) => session.state === "active" || session.state === "expiring",
  ).length;
  const openPrTickets = snapshot.tickets.filter(
    (ticket) => ticket.matchedPr && ticket.matchedPr.state !== "MERGED",
  );
  const mergedPrTickets = snapshot.tickets.filter(
    (ticket) => ticket.matchedPr && ticket.matchedPr.state === "MERGED",
  );
  const blockerTickets = snapshot.tickets.filter(
    (ticket) => ticket.hasBlockers || ticket.stage === "blocker",
  );
  const pendingDecisionItems = snapshot.decisions.reduce(
    (sum, group) => sum + (group.items.length - group.decidedCount),
    0,
  );

  const lines: string[] = [
    `# Daily Engineering Digest — ${snapshot.workspace.name} (${datePart})`,
    "",
    `- **Workspace**: \`${snapshot.workspace.root}\``,
    `- **In-flight tickets**: ${snapshot.tickets.length} (${blockerTickets.length} with blockers)`,
    `- **Pending decisions**: ${pendingDecisionItems} across ${snapshot.decisions.length} source(s)`,
    `- **Workspace agent sessions**: ${workspaceSessions.length} recent (${activeOrWarmCount} active/expiring)`,
  ];

  if (telemetry) {
    lines.push(
      `- **Estimated spend (${telemetry.days}d)**: $${telemetry.totalCostUsd.toFixed(2)} (~$${telemetry.dailyBurnRateUsd.toFixed(2)}/day) · Saved $${telemetry.totalCacheSavingsUsd.toFixed(2)} (${Math.round(telemetry.cacheHitRatio * 100)}% cache hit)`,
    );
  }

  lines.push("", "## Decisions & Blockers Waiting", "");
  if (snapshot.decisions.length === 0 && blockerTickets.length === 0) {
    lines.push("- No pending decisions or blockers.");
  } else {
    for (const group of snapshot.decisions) {
      lines.push(
        `- **${group.title}** (\`${group.sourceId}\`): ${group.decidedCount}/${group.items.length} decided`,
      );
    }
    for (const ticket of blockerTickets) {
      lines.push(
        `- **${ticket.key}** (${ticket.repo}): ${ticket.openBlockers[0] ?? ticket.title}`,
      );
    }
  }

  lines.push("", "## Pull Requests", "");
  if (openPrTickets.length === 0 && mergedPrTickets.length === 0) {
    lines.push("- No tracked PRs in active tickets.");
  } else {
    for (const ticket of openPrTickets) {
      if (ticket.matchedPr) {
        lines.push(
          `- **OPEN** PR #${ticket.matchedPr.number} (${ticket.key} · ${ticket.repo}) — ${ticket.matchedPr.title} · CI: ${ticket.matchedPr.checks}`,
        );
      }
    }
    for (const ticket of mergedPrTickets) {
      if (ticket.matchedPr) {
        lines.push(
          `- **MERGED** PR #${ticket.matchedPr.number} (${ticket.key} · ${ticket.repo}) — ${ticket.matchedPr.title}`,
        );
      }
    }
  }

  lines.push("", "## Recent Workspace Agents", "");
  if (workspaceSessions.length === 0) {
    lines.push("- No recent sessions recorded in this workspace.");
  } else {
    for (const session of workspaceSessions.slice(0, 12)) {
      const costText =
        session.estimatedCostUsd && session.estimatedCostUsd > 0
          ? ` · ~$${session.estimatedCostUsd.toFixed(2)}`
          : "";
      lines.push(
        `- \`${session.harness}\` **${session.title}** (${session.matchedRepo ?? session.shortId}) — ${session.activityPhase ?? session.state}${costText}`,
      );
    }
  }

  return {
    filename: `${datePart}-daily-digest.md`,
    markdown: lines.join("\n") + "\n",
  };
}
