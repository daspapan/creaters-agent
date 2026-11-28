/**
 * System health: placeholder until Phase 0 is built. See the roadmap doc.
 */
export default function SystemPage() {
  return (
    <>
      <h1>System health</h1>
      <div className="card">
        <p>
          Both laptops at a glance: API, database, storage, the Vivobook render gateway and GPU memory. Full
          detail lives in Grafana.
        </p>
        <p className="muted">Coming in Phase 0 (API ready).</p>
      </div>
    </>
  );
}
