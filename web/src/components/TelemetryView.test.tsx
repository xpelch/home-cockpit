import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TelemetrySnapshot } from "../domain/types";
import { TelemetryView } from "./TelemetryView";

const sampleTelemetry: TelemetrySnapshot = {
  days: 7,
  totalCostUsd: 12.45,
  dailyBurnRateUsd: 1.78,
  totalCacheSavingsUsd: 18.2,
  cacheHitRatio: 0.84,
  totalInputTokens: 200000,
  totalCacheReadTokens: 1500000,
  totalCacheCreationTokens: 80000,
  totalOutputTokens: 45000,
  totalTokens: 1825000,
  sessionsCount: 5,
  daily: [
    {
      date: "2026-11-26",
      claudeCostUsd: 4.2,
      codexCostUsd: 1.0,
      antigravityCostUsd: 0.5,
      totalCostUsd: 5.7,
      cacheSavingsUsd: 8.1,
      inputTokens: 100000,
      cacheReadTokens: 700000,
      cacheCreationTokens: 40000,
      outputTokens: 20000,
      sessionsCount: 2,
    },
    {
      date: "2026-11-27",
      claudeCostUsd: 5.5,
      codexCostUsd: 0.75,
      antigravityCostUsd: 0.5,
      totalCostUsd: 6.75,
      cacheSavingsUsd: 10.1,
      inputTokens: 100000,
      cacheReadTokens: 800000,
      cacheCreationTokens: 40000,
      outputTokens: 25000,
      sessionsCount: 3,
    },
  ],
  byHarness: [
    {
      harness: "claude",
      sessionsCount: 3,
      inputTokens: 120000,
      cacheReadTokens: 1000000,
      cacheCreationTokens: 80000,
      outputTokens: 30000,
      totalTokens: 1230000,
      estimatedCostUsd: 9.7,
      cacheSavingsUsd: 14.5,
      cacheHitRatio: 0.83,
    },
  ],
  byModel: [
    {
      harness: "claude",
      model: "claude-opus-5-5",
      sessionsCount: 3,
      totalTokens: 1230000,
      estimatedCostUsd: 9.7,
      cacheSavingsUsd: 14.5,
    },
  ],
  byRepo: [
    {
      repo: "demo",
      sessionsCount: 5,
      inputTokens: 200000,
      cacheReadTokens: 1500000,
      cacheCreationTokens: 80000,
      outputTokens: 45000,
      totalTokens: 1825000,
      estimatedCostUsd: 12.45,
      cacheSavingsUsd: 18.2,
      cacheHitRatio: 0.84,
    },
  ],
  topSessions: [
    {
      harness: "claude",
      surface: "cli",
      sessionId: "sess-top-1",
      shortId: "sess-top",
      title: "Architecture refactor",
      matchedRepo: "demo",
      belongsToWorkspace: true,
      model: "claude-opus-5-5",
      inputTokens: 100000,
      cacheReadTokens: 900000,
      cacheCreationTokens: 50000,
      outputTokens: 20000,
      totalTokens: 1070000,
      estimatedCostUsd: 7.5,
      cacheSavingsUsd: 12.1,
      cacheHitRatio: 0.86,
      lastActivityAt: "2026-11-27T12:00:00Z",
    },
  ],
  generatedAt: "2026-11-27T15:00:00Z",
};

describe("TelemetryView", () => {
  it("renders spend, cache savings, hit ratio, chart, and switches window", async () => {
    const user = userEvent.setup();
    const onChangeDays = vi.fn();
    const onSelectSession = vi.fn();

    render(
      <TelemetryView
        state={{ status: "success", data: sampleTelemetry }}
        days={7}
        onChangeDays={onChangeDays}
        onRefresh={vi.fn()}
        onSelectSession={onSelectSession}
      />,
    );

    expect(screen.getByText("$12.45")).toBeVisible();
    expect(screen.getByText(/~\$1\.78\/day/)).toBeVisible();
    expect(screen.getByText("$18.20")).toBeVisible();
    expect(screen.getByText("84%")).toBeVisible();
    expect(screen.getByRole("img", { name: "Daily estimated spend bar chart" })).toBeVisible();

    await user.selectOptions(screen.getByRole("combobox", { name: "Telemetry view" }), "repo");
    expect(screen.getByText("By Repository")).toBeVisible();
    expect(screen.getAllByText("demo").length).toBeGreaterThanOrEqual(2);

    await user.selectOptions(screen.getByRole("combobox", { name: "Time window" }), "30");
    expect(onChangeDays).toHaveBeenCalledWith(30);

    await user.click(screen.getByRole("button", { name: "Architecture refactor" }));
    expect(onSelectSession).toHaveBeenCalledWith("sess-top-1");
  });

  it("formats large USD amounts with commas and renders Y-axis scale ticks", () => {
    render(
      <TelemetryView
        state={{
          status: "success",
          data: {
            ...sampleTelemetry,
            totalCostUsd: 6763.4,
            totalCacheSavingsUsd: 76421.9,
            daily: [
              { ...sampleTelemetry.daily[0]!, totalCostUsd: 1200, claudeCostUsd: 1200 },
              { ...sampleTelemetry.daily[1]!, totalCostUsd: 1850, claudeCostUsd: 1850 },
            ],
          },
        }}
        days={7}
        onChangeDays={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("$6,763")).toBeVisible();
    expect(screen.getByText("$76,422")).toBeVisible();
    const chart = screen.getByRole("img", { name: "Daily estimated spend bar chart" });
    expect(chart).toHaveTextContent("$0");
    expect(chart).toHaveTextContent("$2,000");
  });
});
