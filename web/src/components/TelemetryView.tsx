import { useState, type ReactNode } from "react";
import type { AsyncState, TelemetrySnapshot } from "../domain/types";

interface TelemetryViewProps {
  readonly state: AsyncState<TelemetrySnapshot>;
  readonly days: number;
  readonly onChangeDays: (days: number) => void;
  readonly onRefresh: () => void;
  readonly onSelectSession?: (sessionId: string) => void;
}

type TelemetryGroupView = "overview" | "repo" | "alerts";

function parseTelemetryGroupView(value: string): TelemetryGroupView {
  switch (value) {
    case "repo":
    case "alerts":
      return value;
    default:
      return "overview";
  }
}

const dayWindowOptions: readonly { readonly days: number; readonly label: string }[] = [
  { days: 1, label: "Last 24h (1d)" },
  { days: 7, label: "Last 7 days (7d)" },
  { days: 14, label: "Last 14 days (14d)" },
  { days: 30, label: "Last 30 days (30d)" },
];

function formatUSD(amount: number): string {
  if (amount >= 1000) {
    return `$${Math.round(amount).toLocaleString("en-US")}`;
  }
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function computeNiceAxisMax(rawMax: number): number {
  if (rawMax <= 0.01) {
    return 1;
  }
  const stepBase = Math.pow(10, Math.floor(Math.log10(rawMax)));
  for (const multiplier of [1, 1.5, 2, 3, 5, 6, 9, 10]) {
    const candidate = stepBase * multiplier;
    if (candidate >= rawMax) {
      return candidate;
    }
  }
  return stepBase * 10;
}

function formatAxisUSD(amount: number): string {
  if (amount <= 0) {
    return "$0";
  }
  if (amount >= 10) {
    return `$${Math.round(amount).toLocaleString("en-US")}`;
  }
  return `$${amount.toFixed(1)}`;
}

function formatTokensCompact(tokens: number): string {
  if (tokens >= 1_000_000_000) {
    return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  }
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`;
  }
  return String(tokens);
}

function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

export function TelemetryView({
  state,
  days,
  onChangeDays,
  onRefresh,
  onSelectSession,
}: TelemetryViewProps): ReactNode {
  const [groupView, setGroupView] = useState<TelemetryGroupView>("overview");

  return (
    <section aria-labelledby="telemetry-heading" className="telemetry-view">
      <div className="telemetry-header">
        <div>
          <h2 id="telemetry-heading" className="master-pane-title" style={{ fontSize: "1.12rem" }}>
            Cost, Tokens &amp; Cache Efficiency
          </h2>
          <p className="ledger-row-note" style={{ margin: "2px 0 0" }}>
            Estimated spend and prompt-cache savings across local Claude Code, Codex, and Antigravity transcripts.
          </p>
        </div>

        <div className="filter-bar" style={{ margin: 0 }}>
          <select
            aria-label="Telemetry view"
            className="input-control select-control-compact"
            value={groupView}
            onChange={(event) => setGroupView(parseTelemetryGroupView(event.target.value))}
          >
            <option value="overview">View: Harness &amp; Model</option>
            <option value="repo">View: By Repository</option>
            <option value="alerts">View: Low Cache Alerts</option>
          </select>
          <select
            aria-label="Time window"
            className="input-control select-control-compact"
            value={String(days)}
            onChange={(event) => onChangeDays(Number(event.target.value))}
          >
            {dayWindowOptions.map((option) => (
              <option key={option.days} value={String(option.days)}>
                {option.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={onRefresh}>
            Refresh
          </button>
        </div>
      </div>

      {state.status === "loading" ? (
        <p className="ledger-row-note">Aggregating local session transcripts...</p>
      ) : state.status === "error" ? (
        <p className="notice-banner notice-banner-error">{state.message}</p>
      ) : (
        <TelemetryBody
          data={state.data}
          groupView={groupView}
          onSelectSession={onSelectSession}
        />
      )}
    </section>
  );
}

function TelemetryBody({
  data,
  groupView,
  onSelectSession,
}: {
  readonly data: TelemetrySnapshot;
  readonly groupView: TelemetryGroupView;
  readonly onSelectSession?: (sessionId: string) => void;
}): ReactNode {
  const maxDailyCost = Math.max(
    0.01,
    ...data.daily.map((bucket) => bucket.totalCostUsd),
  );
  const yAxisMax = computeNiceAxisMax(maxDailyCost);
  const chartWidth = 680;
  const chartHeight = 160;
  const leftPad = 56;
  const plotWidth = chartWidth - leftPad;
  const slotWidth = data.daily.length > 0 ? plotWidth / data.daily.length : plotWidth;
  const barWidth = Math.max(8, Math.min(34, slotWidth - 6));
  const yTicks = [0, yAxisMax / 3, (yAxisMax * 2) / 3, yAxisMax];

  return (
    <div className="telemetry-stack">
      <div className="telemetry-kpi-grid">
        <div className="telemetry-kpi-card">
          <span className="situation-label">Estimated Spend ({data.days}d)</span>
          <strong className="telemetry-kpi-value">{formatUSD(data.totalCostUsd)}</strong>
          <span className="ledger-row-note" style={{ margin: 0 }}>
            ~{formatUSD(data.dailyBurnRateUsd)}/day · {data.sessionsCount} session(s)
          </span>
        </div>

        <div className="telemetry-kpi-card">
          <span className="situation-label">Cache Savings</span>
          <strong className="telemetry-kpi-value" style={{ color: "var(--ok)" }}>
            {formatUSD(data.totalCacheSavingsUsd)}
          </strong>
          <span className="ledger-row-note" style={{ margin: 0 }}>
            {formatTokensCompact(data.totalCacheReadTokens)} cache-read tokens
          </span>
        </div>

        <div className="telemetry-kpi-card">
          <span className="situation-label">Cache Hit Rate</span>
          <strong className="telemetry-kpi-value">{formatPercent(data.cacheHitRatio)}</strong>
          <span className="ledger-row-note" style={{ margin: 0 }}>
            vs {formatTokensCompact(data.totalInputTokens)} uncached input
          </span>
        </div>

        <div className="telemetry-kpi-card">
          <span className="situation-label">Total Tokens</span>
          <strong className="telemetry-kpi-value">{formatTokensCompact(data.totalTokens)}</strong>
          <span className="ledger-row-note" style={{ margin: 0 }}>
            {formatTokensCompact(data.totalOutputTokens)} generated output
          </span>
        </div>
      </div>

      <div className="telemetry-panel">
        <div className="telemetry-panel-header">
          <h3 className="section-heading" style={{ margin: 0 }}>
            Daily Estimated Spend
          </h3>
          <div className="telemetry-legend">
            <span className="telemetry-legend-item">
              <span className="telemetry-swatch telemetry-swatch-claude" /> Claude
            </span>
            <span className="telemetry-legend-item">
              <span className="telemetry-swatch telemetry-swatch-codex" /> Codex
            </span>
            <span className="telemetry-legend-item">
              <span className="telemetry-swatch telemetry-swatch-antigravity" /> Antigravity
            </span>
          </div>
        </div>

        <div className="telemetry-chart-wrap">
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight + 24}`}
            className="telemetry-svg"
            role="img"
            aria-label="Daily estimated spend bar chart"
          >
            {yTicks.map((tickVal, tickIdx) => {
              const yPos = chartHeight - (tickVal / yAxisMax) * (chartHeight - 12);
              return (
                <g key={`y-${tickIdx}`}>
                  <line
                    x1={leftPad}
                    y1={yPos}
                    x2={chartWidth}
                    y2={yPos}
                    stroke={tickIdx === 0 ? "var(--rule-strong)" : "var(--rule)"}
                    strokeDasharray={tickIdx === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={leftPad - 8}
                    y={yPos + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--muted)"
                  >
                    {formatAxisUSD(tickVal)}
                  </text>
                </g>
              );
            })}
            {data.daily.map((bucket, idx) => {
              const xPos = leftPad + idx * slotWidth + (slotWidth - barWidth) / 2;
              const claudeH = (bucket.claudeCostUsd / yAxisMax) * (chartHeight - 12);
              const codexH = (bucket.codexCostUsd / yAxisMax) * (chartHeight - 12);
              const agyH = (bucket.antigravityCostUsd / yAxisMax) * (chartHeight - 12);
              const claudeY = chartHeight - claudeH;
              const codexY = claudeY - codexH;
              const agyY = codexY - agyH;
              const labelEvery = data.daily.length > 14 ? 4 : data.daily.length > 7 ? 2 : 1;

              return (
                <g key={bucket.date}>
                  <title>
                    {`${bucket.date}: ${formatUSD(bucket.totalCostUsd)} (${bucket.sessionsCount} sessions)`}
                  </title>
                  {claudeH > 0 ? (
                    <rect
                      x={xPos}
                      y={claudeY}
                      width={barWidth}
                      height={claudeH}
                      rx={2}
                      fill="var(--accent)"
                    />
                  ) : null}
                  {codexH > 0 ? (
                    <rect
                      x={xPos}
                      y={codexY}
                      width={barWidth}
                      height={codexH}
                      rx={2}
                      fill="var(--ok)"
                    />
                  ) : null}
                  {agyH > 0 ? (
                    <rect
                      x={xPos}
                      y={agyY}
                      width={barWidth}
                      height={agyH}
                      rx={2}
                      fill="var(--new)"
                    />
                  ) : null}
                  {idx % labelEvery === 0 || idx === data.daily.length - 1 ? (
                    <text
                      x={xPos + barWidth / 2}
                      y={chartHeight + 16}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--muted)"
                    >
                      {bucket.date.slice(5)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {groupView === "repo" ? (
        <div className="telemetry-panel">
          <h3 className="section-heading" style={{ marginTop: 0 }}>
            By Repository
          </h3>
          {data.byRepo.length === 0 ? (
            <p className="ledger-row-note">No repository attribution recorded in this window.</p>
          ) : (
            <table className="telemetry-table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Sessions</th>
                  <th>Cache Hit</th>
                  <th>Saved</th>
                  <th>Tokens</th>
                  <th>Est. Cost</th>
                </tr>
              </thead>
              <tbody>
                {data.byRepo.map((row) => (
                  <tr key={row.repo}>
                    <td>
                      <span className="code-chip">{row.repo}</span>
                    </td>
                    <td>{row.sessionsCount}</td>
                    <td>{formatPercent(row.cacheHitRatio)}</td>
                    <td style={{ color: "var(--ok)" }}>{formatUSD(row.cacheSavingsUsd)}</td>
                    <td>{formatTokensCompact(row.totalTokens)}</td>
                    <td>
                      <strong>{formatUSD(row.estimatedCostUsd)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : groupView === "alerts" ? (
        <div className="telemetry-panel">
          <h3 className="section-heading" style={{ marginTop: 0 }}>
            Low Cache Hit Sessions (&lt;50% cache hit, &ge;20k tokens)
          </h3>
          {(() => {
            const coldSessions = data.topSessions.filter(
              (item) => item.totalTokens >= 20000 && item.cacheHitRatio < 0.5,
            );
            if (coldSessions.length === 0) {
              return (
                <p className="ledger-row-note">
                  All heavy sessions in this window maintained &ge;50% prompt-cache hit rates.
                </p>
              );
            }
            return (
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Session</th>
                    <th>Harness</th>
                    <th>Repo</th>
                    <th>Cache Hit</th>
                    <th>Tokens</th>
                    <th>Est. Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {coldSessions.map((item) => (
                    <tr key={item.sessionId}>
                      <td>
                        {onSelectSession ? (
                          <button
                            type="button"
                            className="telemetry-link-btn"
                            onClick={() => onSelectSession(item.sessionId)}
                          >
                            {item.title}
                          </button>
                        ) : (
                          item.title
                        )}
                      </td>
                      <td>
                        <span className="code-chip">{item.harness}</span>
                      </td>
                      <td>{item.matchedRepo ?? "external"}</td>
                      <td style={{ color: "var(--hold)" }}>{formatPercent(item.cacheHitRatio)}</td>
                      <td>{formatTokensCompact(item.totalTokens)}</td>
                      <td>
                        <strong>{formatUSD(item.estimatedCostUsd)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          })()}
        </div>
      ) : (
        <div className="telemetry-two-col">
          <div className="telemetry-panel">
            <h3 className="section-heading" style={{ marginTop: 0 }}>
              By Harness
            </h3>
            {data.byHarness.length === 0 ? (
              <p className="ledger-row-note">No session usage recorded in this window.</p>
            ) : (
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Harness</th>
                    <th>Sessions</th>
                    <th>Cache Hit</th>
                    <th>Saved</th>
                    <th>Est. Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byHarness.map((row) => (
                    <tr key={row.harness}>
                      <td>
                        <span className="code-chip">{row.harness}</span>
                      </td>
                      <td>{row.sessionsCount}</td>
                      <td>{formatPercent(row.cacheHitRatio)}</td>
                      <td style={{ color: "var(--ok)" }}>{formatUSD(row.cacheSavingsUsd)}</td>
                      <td>
                        <strong>{formatUSD(row.estimatedCostUsd)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="telemetry-panel">
            <h3 className="section-heading" style={{ marginTop: 0 }}>
              By Model
            </h3>
            {data.byModel.length === 0 ? (
              <p className="ledger-row-note">No model metrics recorded in this window.</p>
            ) : (
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Sessions</th>
                    <th>Tokens</th>
                    <th>Est. Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byModel.slice(0, 8).map((row) => (
                    <tr key={`${row.harness}-${row.model}`}>
                      <td>
                        <span className="code-chip">{row.model}</span>
                      </td>
                      <td>{row.sessionsCount}</td>
                      <td>{formatTokensCompact(row.totalTokens)}</td>
                      <td>
                        <strong>{formatUSD(row.estimatedCostUsd)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      <div className="telemetry-panel">
        <h3 className="section-heading" style={{ marginTop: 0 }}>
          Top Sessions by Estimated Cost
        </h3>
        {data.topSessions.length === 0 ? (
          <p className="ledger-row-note">No sessions found in this window.</p>
        ) : (
          <table className="telemetry-table">
            <thead>
              <tr>
                <th>Session</th>
                <th>Harness</th>
                <th>Repo</th>
                <th>Tokens</th>
                <th>Saved</th>
                <th>Est. Cost</th>
              </tr>
            </thead>
            <tbody>
              {data.topSessions.map((item) => (
                <tr key={item.sessionId}>
                  <td>
                    {onSelectSession ? (
                      <button
                        type="button"
                        className="telemetry-link-btn"
                        onClick={() => onSelectSession(item.sessionId)}
                      >
                        {item.title}
                      </button>
                    ) : (
                      item.title
                    )}
                  </td>
                  <td>
                    <span className="code-chip">{item.harness}</span>
                  </td>
                  <td>{item.matchedRepo ?? "external"}</td>
                  <td>{formatTokensCompact(item.totalTokens)}</td>
                  <td style={{ color: "var(--ok)" }}>{formatUSD(item.cacheSavingsUsd)}</td>
                  <td>
                    <strong>{formatUSD(item.estimatedCostUsd)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
