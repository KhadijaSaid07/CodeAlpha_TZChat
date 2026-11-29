import { useEffect, useState } from "react";
import { apiRequest } from "../../api/client";
import UserAvatar from "../../components/UserAvatar";

const CATEGORY_BADGES = {
  account: "pill pill-blue",
  social: "pill pill-green",
  messaging: "pill pill-purple",
  group: "pill pill-amber",
  security: "pill pill-red",
};

export default function AdminUserActivitiesPage() {
  const [items, setItems] = useState([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState("");
  const [period, setPeriod] = useState("");
  const [sort, setSort] = useState("newest");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadActivities(pageNum = page, overrides = {}) {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("page", pageNum);
      params.set("sort", overrides.sort ?? sort);
      const cat = overrides.category !== undefined ? overrides.category : category;
      const per = overrides.period !== undefined ? overrides.period : period;
      const q = overrides.search !== undefined ? overrides.search : search;
      const sd = overrides.startDate !== undefined ? overrides.startDate : startDate;
      const ed = overrides.endDate !== undefined ? overrides.endDate : endDate;

      if (cat) params.set("category", cat);
      if (per) params.set("period", per);
      if (q.trim()) params.set("q", q.trim());
      if (sd) params.set("start_date", sd);
      if (ed) params.set("end_date", ed);

      const data = await apiRequest(`/api/admin-api/user-activities/?${params.toString()}`);
      setItems(data.results || []);
      setCount(data.count || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    loadActivities(1);
  }, [category, period, sort]);

  function handleResetFilters() {
    setSearch("");
    setCategory("");
    setPeriod("");
    setStartDate("");
    setEndDate("");
    setSort("newest");
    setPage(1);
    loadActivities(1, {
      search: "",
      category: "",
      period: "",
      startDate: "",
      endDate: "",
      sort: "newest",
    });
  }

  return (
    <div className="card" style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>⚡ All User Activities</h2>
          <p style={{ color: "var(--muted)", fontSize: "0.86rem", marginTop: 4, marginBottom: 0 }}>
            Platform-wide user actions recorded automatically in PostgreSQL (separate from Admin Audit Logs)
          </p>
        </div>
        <span className="pill pill-purple" style={{ fontSize: "0.82rem", padding: "5px 12px" }}>
          {count} Total Records
        </span>
      </div>

      {/* Clean Responsive Filter Bar */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 10,
          padding: 12,
          borderRadius: 12,
          background: "var(--bg)",
          border: "1px solid var(--border)",
          alignItems: "end",
        }}
      >
        <label style={{ display: "grid", gap: 4, fontSize: "0.75rem", color: "var(--muted)", fontWeight: 600 }}>
          Search
          <input
            className="input"
            type="search"
            placeholder="User or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: "0.75rem", color: "var(--muted)", fontWeight: 600 }}>
          Category
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All Categories</option>
            <option value="account">Account</option>
            <option value="social">Social</option>
            <option value="messaging">Messaging</option>
            <option value="group">Group</option>
            <option value="security">Security</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: "0.75rem", color: "var(--muted)", fontWeight: 600 }}>
          Timeframe
          <select className="input" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="">All Time</option>
            <option value="day">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
            <option value="year">This Year</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: "0.75rem", color: "var(--muted)", fontWeight: 600 }}>
          From Date
          <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: "0.75rem", color: "var(--muted)", fontWeight: 600 }}>
          To Date
          <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: "0.75rem", color: "var(--muted)", fontWeight: 600 }}>
          Sort
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </select>
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ flex: 1 }}
            onClick={() => {
              setPage(1);
              loadActivities(1);
            }}
          >
            Apply
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleResetFilters}>
            Reset
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {selected && (
        <div
          className="card"
          style={{
            background: "var(--bg)",
            border: "1.5px solid var(--primary)",
            display: "grid",
            gap: 10,
            padding: 16,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: "0.96rem" }}>Activity #{selected.id} Details</strong>
              <span className={CATEGORY_BADGES[selected.category] || "pill pill-blue"}>{selected.category}</span>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(null)}>✕</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, fontSize: "0.86rem" }}>
            <div>
              <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>User</div>
              <strong>{selected.full_name}</strong> (@{selected.username})
            </div>
            <div>
              <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>Action Type</div>
              <code>{selected.activity_type}</code>
            </div>
            <div>
              <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>Related Object</div>
              <span>{selected.related_object_type || "-"} {selected.related_object_id ? `#${selected.related_object_id}` : ""}</span>
            </div>
            <div>
              <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>Timestamp</div>
              <span>{new Date(selected.created_at).toLocaleString()}</span>
            </div>
          </div>
          <div style={{ fontSize: "0.88rem", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
            <span style={{ color: "var(--muted)" }}>Description: </span>
            {selected.description}
          </div>
        </div>
      )}

      {loading ? (
        <p style={{ color: "var(--muted)" }}>Loading user activities...</p>
      ) : items.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>No user activities match your filter.</p>
      ) : (
        <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.87rem", color: "var(--text)" }}>
            <thead>
              <tr
                style={{
                  textAlign: "left",
                  background: "var(--bg)",
                  color: "var(--text)",
                  borderBottom: "2px solid var(--border)",
                }}
              >
                <th style={{ padding: "11px 14px", fontWeight: 700, fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--muted)" }}>User</th>
                <th style={{ padding: "11px 14px", fontWeight: 700, fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--muted)" }}>Category</th>
                <th style={{ padding: "11px 14px", fontWeight: 700, fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--muted)" }}>Description</th>
                <th style={{ padding: "11px 14px", fontWeight: 700, fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--muted)" }}>Date &amp; Time</th>
                <th style={{ padding: "11px 14px", fontWeight: 700, fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--muted)", textAlign: "right" }}>Details</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a, idx) => (
                <tr
                  key={a.id}
                  style={{
                    borderBottom: "1px solid var(--border)",
                    background:
                      selected?.id === a.id
                        ? "var(--primary-light)"
                        : idx % 2 === 0
                        ? "transparent"
                        : "rgba(124, 58, 237, 0.04)",
                  }}
                >
                  <td style={{ padding: "11px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                      <UserAvatar src={a.profile_picture_url} name={a.full_name} size={32} />
                      <div>
                        <div style={{ fontWeight: 600, color: "var(--text)" }}>{a.full_name}</div>
                        <div style={{ fontSize: "0.76rem", color: "var(--muted)" }}>@{a.username}</div>
                      </div>
                    </div>
                  </td>
                  <td style={{ padding: "11px 14px" }}>
                    <span className={CATEGORY_BADGES[a.category] || "pill pill-blue"}>{a.category}</span>
                  </td>
                  <td style={{ padding: "11px 14px", color: "var(--text)", lineHeight: 1.4 }}>{a.description}</td>
                  <td style={{ padding: "11px 14px", whiteSpace: "nowrap", color: "var(--muted)", fontSize: "0.82rem" }}>
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                  <td style={{ padding: "11px 14px", textAlign: "right" }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelected(a)}>
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <span style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
          Page {page} · Showing {items.length} of {count} records
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={page <= 1}
            onClick={() => {
              const p = page - 1;
              setPage(p);
              loadActivities(p);
            }}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={items.length < 20}
            onClick={() => {
              const p = page + 1;
              setPage(p);
              loadActivities(p);
            }}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
